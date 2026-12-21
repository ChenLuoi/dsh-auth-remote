import { symbols, type Context } from '@deepseek-ai/cordis'
import type DeviceHub from '@deepseek-ai/dsh-device-hub'
import type { DeviceId, DeviceInfo, DeviceList, DeviceLogin } from '@deepseek-ai/dsh-device-hub'
import { isDeepStrictEqual } from 'node:util'
import { AuthError, type AuthService } from '../../auth/service.js'
import type { AuthConnections, SessionPeer } from '../../http/connections.js'
import type { AuthState, DeviceDisplay, SessionDevice, SessionRecord } from '../../storage/state.js'
import type { AuthStateStore } from '../../storage/store.js'
import {
  isConfirmedDeviceId,
  type DeviceLogoutCommand,
  type DeviceLogoutResponse,
  type DeviceManagementAccess,
} from '../../shared/device-management.js'
import { DEVICE_CREDENTIAL_ISSUER, DeviceLogout } from './device-logout.js'

type ConfirmedDevice = Extract<SessionDevice, { deviceId: string }>

interface HubActivation {
  hub: DeviceHub
  bound: WeakSet<SessionPeer>
  observations: Promise<void>
}

function text(value: string | undefined): string | null {
  return (
    value
      ?.replace(/[\u0000-\u001f\u007f]/gu, '')
      .trim()
      .slice(0, 256) || null
  )
}

function displayOf(device: DeviceInfo): DeviceDisplay {
  const name = text(device.browser?.name)
  return {
    kind: text(device.kind) ?? 'unknown',
    secure: device.secure,
    model: text(device.model),
    platform: text(device.platform),
    platformVersion: text(device.platformVersion),
    browser: name ? { name, version: text(device.browser?.version) } : null,
  }
}

function presentation(display: DeviceDisplay) {
  return {
    kind: display.kind,
    secure: display.secure,
    ...(display.model ? { model: display.model } : {}),
    ...(display.platform ? { platform: display.platform } : {}),
    ...(display.platformVersion ? { platformVersion: display.platformVersion } : {}),
    ...(display.browser
      ? {
          browser: {
            name: display.browser.name,
            ...(display.browser.version ? { version: display.browser.version } : {}),
          },
        }
      : {}),
  }
}

/** Own the Hub bindings independently of the protected listener and session lifetime. */
export class AuthDeviceHub {
  private active: HubActivation | undefined
  private readonly logoutDevice: DeviceLogout

  constructor(
    private readonly ctx: Context,
    private readonly auth: AuthService,
    private readonly store: AuthStateStore,
    private readonly connections: AuthConnections,
    private readonly listenerSecure: boolean,
  ) {
    this.logoutDevice = new DeviceLogout(ctx, auth, store, connections)
    ctx.inject(['deviceHub'], (scope) => {
      scope.effect(() => {
        try {
          return this.mount(scope.deviceHub)
        } catch (error) {
          void this.connections.closeAll().catch((cause: unknown) => scope.logger.error(cause))
          throw error
        }
      }, 'auth-remote: native Device Hub')
    })
  }

  admissionSafe(): boolean {
    return this.active !== undefined || this.ctx.get('deviceHub') === undefined
  }

  logout(command: DeviceLogoutCommand, peer?: SessionPeer): Promise<DeviceLogoutResponse> {
    return this.logoutDevice.execute(command, peer)
  }

  access(peer?: SessionPeer): DeviceManagementAccess | undefined {
    const active = this.active
    const hash = peer && this.connections.sessionHashForPeer(peer)
    const session = hash && this.auth.sessionByHash(hash)
    if (!active || !peer || !hash || !session) return undefined
    const device = session.device
    if (!device) return { registration: 'unregistered', canLogout: false }
    if (!device.deviceId) return { registration: 'pending', canLogout: false }
    return {
      registration: 'confirmed',
      loginId: device.loginId,
      canLogout:
        !!this.auth.passwordSession(hash) && active.hub.lookup(peer)?.id === device.deviceId,
    }
  }

  bind(session: SessionRecord, peer: SessionPeer): void {
    if (!session.device || peer.signal.aborted) return
    const active = this.active
    if (!active || active.bound.has(peer)) return
    const device = session.device
    const display = device.deviceId === null ? undefined : presentation(device.display)
    const login: DeviceLogin = {
      ...display,
      id: device.loginId as DeviceId,
      kind: (display?.kind ?? 'browser') as DeviceLogin['kind'],
      secure: this.listenerSecure,
      loginAt: session.createdAt,
      ...(device.deviceId === null ? {} : { lastKnownDeviceId: device.deviceId as DeviceId }),
    }
    active.hub.bindLogin(peer, login)
    active.bound.add(peer)
  }

  private mount(hub: DeviceHub): () => void {
    const activation: HubActivation = { hub, bound: new WeakSet(), observations: Promise.resolve() }
    const native = Reflect.get(hub, symbols.original) as DeviceHub
    if (
      !native ||
      typeof native.list !== 'function' ||
      typeof native.requestLogout !== 'function' ||
      Object.hasOwn(native, 'list') ||
      Object.hasOwn(native, 'requestLogout')
    )
      throw new Error('auth-remote: incompatible native Device Hub service')
    const undo: Array<() => void> = []
    const detach = () => {
      if (this.active === activation) this.active = undefined
      for (const dispose of undo.splice(0).reverse()) dispose()
    }
    const adapter = this
    const list = native.list
    try {
      Object.defineProperty(native, 'list', {
        configurable: true,
        value(this: DeviceHub, signal: AbortSignal) {
          const peer = this.ctx.invocation?.peer as SessionPeer | undefined
          return adapter.list(this, list, peer, signal)
        },
      })
      undo.push(() => {
        Reflect.deleteProperty(native, 'list')
      })
      undo.push(this.logoutDevice.mount(hub, native))
      this.active = activation
      undo.push(
        hub.observeLifecycle((event) => {
          if (event.type !== 'snapshot' && event.type !== 'identified') return
          const bindings = event.type === 'snapshot' ? event.bindings : [event]
          return this.observe(activation, async () => {
            for (const binding of bindings) {
              if (!isConfirmedDeviceId(binding.deviceId)) continue
              for (const [hash, peer] of this.connections.activePeers()) {
                if (peer.id === binding.peerId)
                  await this.identify(activation, hash, peer, binding.deviceId)
              }
            }
          })
        }),
      )
      undo.push(
        hub.observeDirectory((event) => {
          if (event.type === 'updated' && isConfirmedDeviceId(event.device.id))
            return this.observe(activation, () => this.updateDisplay(activation, event.device))
        }),
      )
      for (const [hash, peer] of this.connections.activePeers()) {
        const session = this.auth.sessionByHash(hash)
        if (session) this.bind(session, peer)
      }
      return detach
    } catch (error) {
      detach()
      throw error
    }
  }

  private observe(active: HubActivation, run: () => Promise<void>): Promise<void> {
    // Hub observers deliver in order without awaiting persistence.
    const next = active.observations.then(() => {
      if (this.active === active && this.store.healthy()) return run()
    })
    active.observations = next.catch(() => {})
    return next
  }

  private async identify(
    active: HubActivation,
    hash: string,
    peer: SessionPeer,
    id: string,
  ): Promise<void> {
    const valid = () =>
      this.active === active && !peer.signal.aborted && active.hub.lookup(peer)?.id === id
    const before = this.auth.sessionByHash(hash)?.device
    if (!valid() || !before || before.deviceId === id) return
    let revoked = false
    const confirmed = await this.store.transact(
      (draft) => {
        const current = this.auth.sessionByHash(hash, draft)
        const known = current?.device
        const device = active.hub.lookup(peer)
        if (
          !current ||
          !known ||
          known.loginId !== before.loginId ||
          known.deviceId !== before.deviceId ||
          !device ||
          !valid()
        )
          return false
        if (this.logoutDevice.revoking(id)) {
          delete draft.sessions[hash]
          revoked = true
          return false
        }
        current.device = { ...known, deviceId: id, display: displayOf(device) }
        return true
      },
      (state) => {
        if (
          !valid() ||
          !(revoked ? this.logoutDevice.revoking(id) : this.auth.sessionByHash(hash, state))
        )
          throw new AuthError('unauthorized')
      },
    )
    if (confirmed && valid()) {
      if (before.deviceId !== null)
        active.hub.notifyDeviceCredentialsChanged(
          DEVICE_CREDENTIAL_ISSUER,
          before.deviceId as DeviceId,
        )
      active.hub.notifyDeviceCredentialsChanged(DEVICE_CREDENTIAL_ISSUER, id as DeviceId)
    }
  }

  private async updateDisplay(active: HubActivation, device: DeviceInfo): Promise<void> {
    if (this.active !== active || !this.store.healthy()) return
    const display = displayOf(device)
    const affected = (state: AuthState) =>
      Object.entries(state.sessions).filter(
        ([hash, session]) =>
          session.device?.deviceId === device.id &&
          this.auth.sessionByHash(hash, state) &&
          !isDeepStrictEqual(session.device.display, display),
      )
    if (affected(this.store.current()).length === 0) return
    await this.store.transact((draft) => {
      if (this.active !== active) return
      for (const [, session] of affected(draft))
        (session.device as ConfirmedDevice).display = display
    })
  }

  private list(
    hub: DeviceHub,
    list: DeviceHub['list'],
    peer: SessionPeer | undefined,
    signal: AbortSignal,
  ): DeviceList {
    const hash = peer && this.connections.sessionHashForPeer(peer)
    const state = this.store.current()
    const caller = hash && this.auth.sessionByHash(hash, state)
    if (!peer || !caller) throw new AuthError('unauthorized')
    const native = list.call(hub, signal)
    const registered = caller.device?.deviceId ?? caller.device?.loginId
    const currentDeviceId = native.currentDeviceId === registered ? native.currentDeviceId : null
    if (caller.source === 'delegated') {
      const own = hub.lookup(peer)
      return { ...native, currentDeviceId, devices: own && own.id === registered ? [own] : [] }
    }

    const offline = new Map<string, DeviceInfo>()
    const provisional = new Set<string>()
    for (const [key, record] of Object.entries(state.sessions)) {
      const entry = record.device
      if (!entry || !this.auth.sessionByHash(key, state)) continue
      if (entry.deviceId === null) {
        provisional.add(entry.loginId)
        continue
      }
      const old = offline.get(entry.deviceId)
      if (old?.lastLoginAt !== undefined && old.lastLoginAt > record.createdAt) continue
      offline.set(entry.deviceId, {
        ...presentation(entry.display),
        id: entry.deviceId as DeviceId,
        lastLoginAt: record.createdAt,
        states: [{ source: 'dsh/gateway', status: 'disconnected' }],
      })
    }
    const visible = native.devices.filter((entry) =>
      isConfirmedDeviceId(entry.id)
        ? offline.has(entry.id)
        : provisional.has(entry.id) ||
          entry.states.some(
            ({ source, status }) => source === 'dsh/admission' && status === 'pending',
          ),
    )
    for (const entry of visible) offline.delete(entry.id)
    return { ...native, currentDeviceId, devices: [...visible, ...offline.values()] }
  }
}
