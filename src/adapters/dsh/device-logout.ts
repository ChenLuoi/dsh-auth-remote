import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type DeviceHub from '@deepseek-ai/dsh-device-hub'
import type { DeviceId, DeviceLogoutResult } from '@deepseek-ai/dsh-device-hub'
import { AuthError, type AuthService } from '../../auth/service.js'
import type { AuthConnections, SessionPeer } from '../../http/connections.js'
import { HttpFailure } from '../../http/routes.js'
import {
  isConfirmedDeviceId,
  type DeviceLogoutCommand,
  type DeviceLogoutResponse,
} from '../../shared/device-management.js'
import type { AuthStateStore } from '../../storage/store.js'

export const DEVICE_CREDENTIAL_ISSUER = 'dsh-auth-remote'
const ACKNOWLEDGEMENT_MS = 5000
const RETRY_MS = 1000
const AUTHORIZATION_MS = 60_000

interface ActiveHub {
  hub: DeviceHub
  lifetime: AbortController
}

interface Actor {
  hash: string
  deviceId: string
  securityVersion: number
  peer: SessionPeer
}

interface Receipt {
  ownerHash: string
  ownerDevice: string
  securityVersion: number
  target: string
  authorizedUntil: number
  complete: boolean
  retryAt: number
  inFlight?: Promise<DeviceLogoutResponse>
}

interface Operation {
  actor: Actor
  target: string
  active: ActiveHub
  invoked: boolean
  authorizedUntil: number
}

export class DeviceLogout {
  private active: ActiveHub | undefined
  private readonly receipts = new Map<string, Receipt>()
  private readonly targets = new Map<string, Operation>()
  private readonly operations = new AsyncLocalStorage<Operation>()

  constructor(
    private readonly ctx: Context,
    private readonly auth: AuthService,
    private readonly store: AuthStateStore,
    private readonly connections: AuthConnections,
  ) {
    ctx.effect(
      () =>
        store.subscribe((_previous, state) => {
          for (const [key, receipt] of this.receipts) {
            if (!auth.passwordSession(receipt.ownerHash, state)) this.receipts.delete(key)
          }
        }),
      'auth-remote: device logout receipts',
    )
  }

  mount(hub: DeviceHub, native: DeviceHub): () => void {
    const active = { hub, lifetime: new AbortController() }
    const request = native.requestLogout
    const adapter = this
    Object.defineProperty(native, 'requestLogout', {
      configurable: true,
      async value(this: DeviceHub, target: DeviceId, signal: AbortSignal) {
        const operation = adapter.operations.getStore()
        if (
          !operation ||
          operation.active !== active ||
          operation.target !== target ||
          operation.invoked ||
          this.ctx.invocation?.peer !== operation.actor.peer ||
          !adapter.valid(operation)
        ) {
          throw new AuthError('unauthorized')
        }
        operation.invoked = true
        return request.call(this, target, signal)
      },
    })
    try {
      const removeProvider = hub.registerLogoutProvider(DEVICE_CREDENTIAL_ISSUER, {
        mode: 'revoke',
        ownsDevice: (target) => !!this.authorizedOperation(active, target),
        revokeDevice: async (target) => {
          const operation = this.authorizedOperation(active, target)
          if (!operation) return { state: 'failed' }
          const { actor } = operation
          await this.auth.revokeDeviceSessions(
            actor.hash,
            actor.securityVersion,
            actor.deviceId,
            target,
            () => this.recognizedSessions(active),
            () => this.valid(operation),
          )
          return { state: this.hasTarget(target, active) ? 'partial' : 'revoked' }
        },
        onLogoutFailed: ({ code }) => this.ctx.logger.warn('Device logout was unconfirmed', code),
      })
      this.active = active
      return () => {
        if (this.active === active) this.active = undefined
        active.lifetime.abort()
        try {
          removeProvider()
        } finally {
          Reflect.deleteProperty(native, 'requestLogout')
        }
      }
    } catch (error) {
      Reflect.deleteProperty(native, 'requestLogout')
      throw error
    }
  }

  revoking(target: string): boolean {
    const operation = this.targets.get(target)
    return !!operation?.invoked && this.valid(operation)
  }

  async execute(
    command: DeviceLogoutCommand,
    peer: SessionPeer | undefined,
  ): Promise<DeviceLogoutResponse> {
    const hash = peer && this.connections.sessionHashForPeer(peer)
    const owner = hash && this.auth.passwordSession(hash)
    if (!peer || !hash || !owner) throw new AuthError('unauthorized')
    const active = this.active
    if (!active) throw new HttpFailure(503, 'device_hub_unavailable')
    const deviceId = owner.device?.deviceId
    if (!deviceId || active.hub.lookup(peer)?.id !== deviceId)
      throw new HttpFailure(409, 'device_not_identified')
    if (deviceId === command.deviceId) throw new HttpFailure(409, 'current_device')

    const key = hash + ':' + command.requestId
    let receipt = this.receipts.get(key)
    if (
      receipt &&
      (receipt.target !== command.deviceId ||
        receipt.ownerDevice !== deviceId ||
        receipt.securityVersion !== owner.securityVersion)
    )
      throw new AuthError('conflict')
    if (receipt?.complete) return { status: 'completed' }
    if (receipt?.inFlight) return this.acknowledge(receipt.inFlight)
    const now = performance.now()
    if (receipt && receipt.retryAt > now) throw new AuthError('rate_limited', 1)
    if (this.targets.has(command.deviceId)) throw new AuthError('busy', 1)
    const authorizedUntil = receipt && receipt.authorizedUntil > now ? receipt.authorizedUntil : 0
    if (!authorizedUntil && !this.hasTarget(command.deviceId, active))
      throw new HttpFailure(404, 'device_not_found')

    receipt ??= {
      ownerHash: hash,
      ownerDevice: deviceId,
      securityVersion: owner.securityVersion,
      target: command.deviceId,
      authorizedUntil: 0,
      complete: false,
      retryAt: 0,
    }
    receipt.authorizedUntil = authorizedUntil
    this.receipts.set(key, receipt)
    const operation: Operation = {
      actor: { hash, deviceId, securityVersion: owner.securityVersion, peer },
      active,
      target: command.deviceId,
      invoked: false,
      authorizedUntil,
    }
    this.targets.set(command.deviceId, operation)
    const current = receipt
    const pending = this.finish(operation, current, command.code).finally(() => {
      delete current.inFlight
      current.retryAt = performance.now() + RETRY_MS
      this.targets.delete(command.deviceId)
      if (!current.authorizedUntil) this.receipts.delete(key)
    })
    current.inFlight = pending
    return this.acknowledge(pending)
  }

  private recognizedSessions(active: ActiveHub): ReadonlyMap<string, string> {
    const devices = new Map<string, string>()
    for (const [hash, peer] of this.connections.activePeers()) {
      if (peer.signal.aborted) continue
      const id = active.hub.lookup(peer)?.id
      if (isConfirmedDeviceId(id)) devices.set(hash, id)
    }
    return devices
  }

  private hasTarget(id: string, active: ActiveHub): boolean {
    const state = this.store.current()
    const recognized = this.recognizedSessions(active)
    return Object.entries(state.sessions).some(
      ([hash, session]) =>
        session.device &&
        (recognized.get(hash) ?? session.device.deviceId) === id &&
        this.auth.sessionByHash(hash, state) !== null,
    )
  }

  private valid({ active, actor, authorizedUntil }: Operation): boolean {
    if (
      this.active !== active ||
      active.lifetime.signal.aborted ||
      (authorizedUntil !== 0 && authorizedUntil <= performance.now()) ||
      this.connections.sessionHashForPeer(actor.peer) !== actor.hash
    )
      return false
    const owner = this.auth.passwordSession(actor.hash)
    return (
      owner?.securityVersion === actor.securityVersion &&
      owner.device?.deviceId === actor.deviceId &&
      active.hub.lookup(actor.peer)?.id === actor.deviceId
    )
  }

  private authorizedOperation(active: ActiveHub, target: DeviceId): Operation | undefined {
    const operation = this.operations.getStore()
    if (
      operation?.invoked &&
      operation.target === target &&
      operation.active === active &&
      this.valid(operation)
    )
      return operation
    return undefined
  }

  private async finish(
    operation: Operation,
    receipt: Receipt,
    code: string | undefined,
  ): Promise<DeviceLogoutResponse> {
    const { active, actor, target } = operation
    if (!operation.authorizedUntil) {
      await this.auth.authorizeRemote(
        actor.hash,
        code,
        async () => undefined,
        () => this.valid(operation) && this.hasTarget(target, active),
        true,
      )
      operation.authorizedUntil = receipt.authorizedUntil = performance.now() + AUTHORIZATION_MS
    }
    if (!this.valid(operation)) throw new AuthError('unauthorized')
    const gateway = this.ctx.get('typertGateway')
    if (!gateway) throw new HttpFailure(503, 'device_hub_unavailable')
    const result = (await this.operations.run(operation, () =>
      gateway.invoke({
        namespace: 'deviceHub',
        method: 'requestLogout',
        args: { deviceId: target },
        peer: actor.peer,
        signal: AbortSignal.any([active.lifetime.signal, actor.peer.signal]),
      }),
    )) as DeviceLogoutResult
    if (
      result.status !== 'completed' ||
      !result.issuers.some(
        (issuer) => issuer.issuer === DEVICE_CREDENTIAL_ISSUER && issuer.state === 'revoked',
      ) ||
      !this.valid(operation) ||
      this.hasTarget(target, active)
    )
      throw new HttpFailure(503, 'device_logout_unconfirmed')
    receipt.complete = true
    return { status: 'completed' }
  }

  private async acknowledge(pending: Promise<DeviceLogoutResponse>): Promise<DeviceLogoutResponse> {
    const timer = new AbortController()
    try {
      return await Promise.race([
        pending,
        delay(ACKNOWLEDGEMENT_MS, undefined, { signal: timer.signal, ref: false }).then(() => {
          throw new AuthError('busy', 1)
        }),
      ])
    } finally {
      timer.abort()
    }
  }
}
