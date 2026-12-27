import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import DeviceHub, {
  type DeviceId,
  type DeviceList,
  type DevicePresence,
} from '@deepseek-ai/dsh-device-hub'
import { expect } from '@playwright/test'
import { AuthRemoteWebServer } from '../../src/index.js'
import { connectionAuthentication } from '../../src/adapters/dsh/connection-provider.js'
import { AuthService } from '../../src/auth/service.js'
import { sessionHash } from '../../src/auth/sessions.js'
import { totpCode } from '../../src/auth/totp.js'
import { DELEGATION_PATH } from '../../src/shared/delegation.js'
import {
  DEVICE_LOGOUT_PATH,
  isConfirmedDeviceId,
  type DeviceLogoutCommand,
} from '../../src/shared/device-management.js'
import type { StoreOptions } from '../../src/storage/store.js'
import {
  nativeCertPath,
  nativeHttp,
  nativeKeyPath,
  nativeMux,
  nativeRpc,
  nativeStream,
} from '../helpers/native-http.js'
import { mountProviderServices } from '../helpers/provider-sdk.js'

const require = createRequire(import.meta.url)
const password = 'isolated device hub password'
const publicUrl = 'https://device-hub.test/'

async function prepareProfile(profile: string) {
  const scope = join(profile, 'node_modules', '@deepseek-ai')
  await mkdir(join(scope, 'dsh-web-app'), { recursive: true })
  await writeFile(
    join(scope, 'dsh-web-app/package.json'),
    JSON.stringify({
      name: '@deepseek-ai/dsh-web-app',
      version: '0.4.0-alpha.1',
      dependencies: { '@deepseek-ai/dsh-device-hub': '0.4.0-alpha.1' },
    }),
  )
  for (const name of ['dsh-device-hub', 'dsh-host-webserver', 'dsh-client-connection']) {
    await symlink(dirname(require.resolve(`@deepseek-ai/${name}/package.json`)), join(scope, name))
  }
}

async function mountHub(ctx: Context) {
  const fiber = ctx.plugin(DeviceHub, { browserProfileRecognition: false })
  await fiber.await()
  await ctx.fiber.await()
  const hub = ctx.deviceHub
  return { fiber, hub, recognition: hub.registerRecognition('fixture') }
}

async function start(profile: string, tls = false) {
  const ctx = new Context()
  ctx.provide('profileContext', {
    dir: profile,
    name: 'web',
    installAnchor: join(profile, 'package.json'),
  } as never)
  ctx.provide('webStartup', { host: '127.0.0.1', port: 0 } as never)
  const records = new Map<unknown, unknown>()
  ctx.provide('credentials', {
    readRecord: async (key: unknown) => records.get(key),
    modifyRecord: async (key: unknown, mutate: (value: unknown) => Promise<unknown>) => {
      const record = await mutate(records.get(key))
      if (record !== undefined) records.set(key, record)
      return records.get(key)
    },
    deleteRecord: async (key: unknown) => {
      records.delete(key)
    },
  } as never)
  try {
    await ctx.plugin(AuthRemoteWebServer, {
      requireTotp: false,
      publicUrl,
      preserveOriginPaths: ['/api'],
      ...(tls ? { tlsCert: nativeCertPath, tlsKey: nativeKeyPath } : {}),
    })
    await ctx.fiber.await()
    const server = ctx.webServer as AuthRemoteWebServer
    await ctx.plugin(Connection, { trustedHosts: [...server.connectionTrustedHosts] })
    await mountProviderServices(ctx, server)
    const origin = `${server.protocol}//127.0.0.1:${server.port}`
    const cookie = (token: string) => `dsh_auth_remote=${token}`
    const peer = (token: string) => {
      const result = connectionAuthentication(ctx.connection).authenticate({
        headers: { host: new URL(origin).host, origin, cookie: cookie(token) },
        method: 'POST',
        url: '/api/deviceHub/list',
      })
      assert('peer' in result)
      return result.peer
    }
    const invoke = (token: string, method: string, args: Record<string, unknown> = {}) =>
      nativeRpc(origin, 'deviceHub/' + method, args, { cookie: cookie(token) })
    const list = async (token: string): Promise<DeviceList> => {
      const response = await invoke(token, 'list')
      assert.equal(response.status, 200)
      const { result } = JSON.parse(response.body)
      assert(result.ok, 'native directory did not produce a result')
      return result.value
    }
    const logout = (token: string, command: DeviceLogoutCommand, source = origin) =>
      fetch(origin + DEVICE_LOGOUT_PATH, {
        method: 'POST',
        headers: { origin: source, cookie: cookie(token), 'content-type': 'application/json' },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(12_000),
      })
    return {
      ctx,
      server,
      origin,
      cookie,
      peer,
      invoke,
      list,
      logout,
      close: () => ctx.fiber.dispose(),
    }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

async function passwordLogin(auth: AuthService, backupCode?: string): Promise<string> {
  const login = await auth.login('owner', password)
  if (backupCode !== undefined) {
    assert.equal(login.kind, 'mfa')
    if (login.kind === 'mfa') return (await auth.verifyMfa(login.challenge, backupCode)).token
  }
  assert(login.kind === 'session')
  return login.token
}

async function recognize(
  host: Awaited<ReturnType<typeof start>>,
  native: Awaited<ReturnType<typeof mountHub>>,
  token: string,
  key = randomUUID(),
) {
  const peer = host.peer(token)
  native.recognition.identify(peer, key)
  const current = () => host.server.authentication.session(token)?.device?.deviceId
  const deviceId = native.hub.lookup(peer)?.id
  assert(isConfirmedDeviceId(deviceId))
  await expect.poll(current).toBe(deviceId)
  return { id: current()! as DeviceId, peer, key }
}

test(
  'the real Hub registers only eligible sessions, isolates B and restores offline devices',
  { timeout: 30_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-hub-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    const mounts = new AbortController()
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const { ctx, server, invoke, list, peer, origin, cookie } = host
      const auth = server.authentication
      await auth.initialize('owner', password)
      const signedIn = await auth.login('owner', password)
      assert(signedIn.kind === 'session')
      const owner = signedIn.token
      const record = auth.session(owner)!
      assert.equal(record.device?.deviceId, null)
      const delegated = await auth.claimRemote(sessionHash(owner), record.securityVersion, 3)
      const visitor = delegated.token
      const oldAuth = new AuthService(server.storage, { requireTotp: false, sessionHours: 168 })
      const legacy = await oldAuth.login('owner', password).finally(() => oldAuth.dispose())
      assert(legacy.kind === 'session')
      assert.equal(auth.session(legacy.token)?.device, null)
      const aPeer = peer(owner)
      const bPeer = peer(visitor)
      const unregistered = peer(legacy.token)
      assert.equal(
        (await nativeHttp(origin, '/auth-remote/me', { cookie: cookie(visitor) })).status,
        200,
      )

      const first = await mountHub(ctx)
      assert.equal(first.hub.lookup(unregistered), undefined)
      assert.equal((await list(owner)).currentDeviceId, null)
      assert.deepEqual(
        (await list(visitor)).devices.map(({ id }) => id),
        [auth.session(visitor)!.device!.loginId],
      )
      const aRecognition = randomUUID()
      const bRecognition = randomUUID()
      first.recognition.identify(aPeer, aRecognition)
      first.recognition.identify(bPeer, bRecognition)
      await expect
        .poll(() =>
          [auth.session(owner)?.device?.deviceId, auth.session(visitor)?.device?.deviceId].every(
            isConfirmedDeviceId,
          ),
        )
        .toBe(true)
      const aDevice = auth.session(owner)!.device!.deviceId!
      const bDevice = auth.session(visitor)!.device!.deviceId!
      assert.notEqual(aDevice, bDevice)
      assert.deepEqual(
        new Set((await list(owner)).devices.map(({ id }) => id)),
        new Set([aDevice, bDevice]),
      )
      assert.deepEqual(
        (await list(visitor)).devices.map(({ id }) => id),
        [bDevice],
      )
      assert.equal((await list(visitor)).currentDeviceId, bDevice)
      assert.equal((await nativeRpc(origin, 'deviceHub/list', {})).status, 401)
      assert.equal((await invoke(owner, 'requestLogout', { deviceId: bDevice })).status, 403)

      const gateway = ctx.typertGateway
      const remote = (method: string, actor: typeof aPeer, args: Record<string, unknown> = {}) =>
        gateway.invoke({ namespace: 'deviceHub', method, peer: actor, args, signal: mounts.signal })
      assert.deepEqual(
        ((await remote('list', bPeer)) as DeviceList).devices.map(({ id }) => id),
        [bDevice],
      )
      await assert.rejects(remote('requestLogout', aPeer, { deviceId: bDevice }))
      const viewer = ctx.connection.createPeer({
        principal: {
          kind: 'share-viewer',
          shareId: 'device-hub-fixture' as never,
          actor: { providerId: 'local', tenantId: 'test', subjectId: 'viewer' },
        },
      })
      try {
        await assert.rejects(remote('list', viewer))
        await assert.rejects(remote('requestLogout', viewer, { deviceId: bDevice }))
      } finally {
        await viewer.dispose()
      }
      const live = await gateway.stream({
        namespace: 'deviceHub',
        method: 'presence',
        peer: bPeer,
        args: {},
        signal: mounts.signal,
      })
      const events = live[Symbol.asyncIterator]()
      assert.equal(((await events.next()).value as DevicePresence).hostId, first.hub.hostId)
      assert.equal(first.hub.hasPresence(bPeer), true)
      await remote('reportBrowserDetails', bPeer, {
        details: { platform: 'Linux', browser: { name: 'Chromium' } },
      })
      await expect
        .poll(
          async () => (await list(owner)).devices.find(({ id }) => id === bDevice)?.browser?.name,
        )
        .toBe('Chromium')
      await expect
        .poll(() => {
          const device = auth.session(visitor)?.device
          return device?.deviceId ? device.display.browser?.name : undefined
        })
        .toBe('Chromium')
      await events.return?.()

      const provisional = await auth.login('owner', password)
      assert(provisional.kind === 'session')
      const provisionalId = auth.session(provisional.token)!.device!.loginId
      const pendingId = randomUUID() as DeviceId
      const withdraw = first.hub.pending({ id: pendingId, kind: 'browser', secure: false })
      try {
        const pendingPeer = peer(provisional.token)
        const stream = await gateway.stream({
          namespace: 'deviceHub',
          method: 'presence',
          peer: pendingPeer,
          args: {},
          signal: mounts.signal,
        })
        const updates = stream[Symbol.asyncIterator]()
        try {
          assert.equal((await updates.next()).done, false)
          assert.deepEqual(
            new Set((await list(owner)).devices.map(({ id }) => id)),
            new Set([aDevice, bDevice, provisionalId, pendingId]),
          )
          await auth.logout(provisional.token)
          assert.deepEqual(
            new Set((await list(owner)).devices.map(({ id }) => id)),
            new Set([aDevice, bDevice, pendingId]),
          )
        } finally {
          await updates.return?.()
        }
      } finally {
        withdraw()
      }

      await first.fiber.dispose()
      await first.fiber.dispose()
      assert.equal(
        (await nativeHttp(origin, '/auth-remote/me', { cookie: cookie(visitor) })).status,
        200,
      )
      const reload = await mountHub(ctx)
      assert.equal(reload.hub.lookup(unregistered), undefined)
      assert.equal(reload.hub.lookup(aPeer)?.id, record.device!.loginId)
      reload.recognition.identify(aPeer, aRecognition)
      const offline = (await list(owner)).devices.find(({ id }) => id === bDevice)
      assert.equal(offline?.browser?.name, 'Chromium')
      assert.deepEqual(offline?.states, [{ source: 'dsh/gateway', status: 'disconnected' }])
      assert.equal(auth.session(visitor)?.expiresAt, delegated.expiresAt)
      reload.recognition.identify(bPeer, bRecognition)
      assert.deepEqual(
        (await list(visitor)).devices.map(({ id }) => id),
        [bDevice],
      )

      await host.close()
      host = await start(profile)
      const restarted = host
      const cold = restarted.ctx.plugin(DeviceHub, { browserProfileRecognition: false })
      await cold.await()
      await restarted.ctx.fiber.await()
      const contents = await restarted.list(owner)
      assert.deepEqual(new Set(contents.devices.map(({ id }) => id)), new Set([aDevice, bDevice]))
      assert.equal(contents.currentDeviceId, null)
      assert.equal(restarted.server.authentication.session(legacy.token)?.device, null)
    } finally {
      mounts.abort()
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'Hub restart reconciles changed recognition and revokes the newly recognized session',
  { timeout: 20_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-changed-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    const resume = Promise.withResolvers<void>()
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const { ctx, server, cookie, origin, logout, list } = host
      const auth = server.authentication
      await auth.initialize('owner', password)
      const owner = await passwordLogin(auth)
      const target = await passwordLogin(auth)
      const other = await passwordLogin(auth)
      const hub = await mountHub(ctx)
      const actor = await recognize(host, hub, owner)
      const prior = await recognize(host, hub, target)
      const otherDevice = await recognize(host, hub, other)
      await hub.fiber.dispose()
      const restarted = await mountHub(ctx)
      await recognize(host, restarted, owner, actor.key)
      const writing = Promise.withResolvers<void>()
      const fault = Reflect.get(server.storage, 'options') as StoreOptions
      fault.onStage = async (stage) => {
        if (stage !== 'beforeRename') return
        delete fault.onStage
        writing.resolve()
        await resume.promise
      }
      restarted.recognition.identify(host.peer(target), randomUUID())
      const changed = restarted.hub.lookup(host.peer(target))!.id
      assert.notEqual(changed, prior.id)
      await writing.promise
      assert.equal(auth.session(target)?.device?.deviceId, prior.id)
      const removed = await logout(owner, {
        deviceId: prior.id,
        requestId: randomUUID(),
        confirmed: true,
      })
      assert.equal(removed.status, 404)
      const signOut = logout(owner, { deviceId: changed, requestId: randomUUID(), confirmed: true })
      resume.resolve()
      const response = await signOut
      assert.equal(response.status, 200, await response.clone().text())
      assert.equal(
        (await nativeHttp(origin, '/auth-remote/me', { cookie: cookie(target) })).status,
        401,
      )
      restarted.recognition.identify(host.peer(other), otherDevice.key)
      assert.deepEqual(
        new Set((await list(owner)).devices.map(({ id }) => id)),
        new Set([actor.id, otherDevice.id]),
      )
      assert(auth.session(other))

      const returning = await passwordLogin(auth)
      const same = await recognize(host, restarted, returning, prior.key)
      const previousSession = auth.session(returning)!
      await restarted.fiber.dispose()
      const reloaded = await mountHub(ctx)
      const updated = await recognize(host, reloaded, returning)
      assert.notEqual(updated.id, same.id)
      assert.deepEqual(auth.session(returning), {
        ...previousSession,
        device: { ...previousSession.device, deviceId: updated.id },
      })
    } finally {
      resume.resolve()
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'Hub binding reports listener TLS across public forwarding and a direct TLS restart',
  { timeout: 20_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-tls-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const auth = host.server.authentication
      await auth.initialize('owner', password)
      const owner = await passwordLogin(auth)
      const hub = await mountHub(host.ctx)
      const forwarded = await nativeRpc(
        host.origin,
        'deviceHub/list',
        {},
        {
          host: new URL(publicUrl).host,
          origin: new URL(publicUrl).origin,
          cookie: host.cookie(owner),
        },
      )
      assert.equal(forwarded.status, 200, forwarded.body)
      const { id, key, peer } = await recognize(host, hub, owner)
      assert.equal(hub.hub.lookup(peer)?.secure, false)
      const before = auth.session(owner)?.device
      assert.equal(before?.deviceId && before.display.secure, false)

      await host.close()
      host = await start(profile, true)
      const restarted = host
      const secureHub = await mountHub(restarted.ctx)
      const direct = await nativeRpc(
        restarted.origin,
        'deviceHub/list',
        {},
        {
          cookie: restarted.cookie(owner),
          servername: 'localhost',
        },
      )
      assert.equal(direct.status, 200, direct.body)
      const securePeer = restarted.peer(owner)
      assert.equal(secureHub.hub.lookup(securePeer)?.secure, true)
      secureHub.recognition.identify(securePeer, key)
      assert.equal(secureHub.hub.lookup(securePeer)?.id, id)
      assert.equal(secureHub.hub.lookup(securePeer)?.secure, true)
      await expect
        .poll(() => {
          const device = restarted.server.authentication.session(owner)?.device
          return device?.deviceId && device.display.secure
        })
        .toBe(true)
    } finally {
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'directory persistence handles updates during identification and when display returns to its prior value',
  { timeout: 20_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-display-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    const resumeIdentification = Promise.withResolvers<void>()
    const resumeUpdate = Promise.withResolvers<void>()
    const lifetime = new AbortController()
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const { ctx, server, list } = host
      const auth = server.authentication
      await auth.initialize('owner', password)
      const owner = await passwordLogin(auth)
      const target = await passwordLogin(auth)
      const native = await mountHub(ctx)
      const actor = await recognize(host, native, owner)
      const peer = host.peer(target)
      const signal = lifetime.signal
      const presence = await ctx.typertGateway.stream({
        namespace: 'deviceHub',
        method: 'presence',
        peer,
        args: {},
        signal,
      })
      const updates = presence[Symbol.asyncIterator]()
      await updates.next()
      const report = (name: string) =>
        ctx.typertGateway.invoke({
          namespace: 'deviceHub',
          method: 'reportBrowserDetails',
          peer,
          args: { details: { browser: { name } } },
          signal,
        })
      const fault = Reflect.get(server.storage, 'options') as StoreOptions
      const pauseCommit = (resume: Promise<void>) => {
        const writing = Promise.withResolvers<void>()
        fault.onStage = async (stage) => {
          if (stage !== 'beforeRename') return
          delete fault.onStage
          writing.resolve()
          await resume
        }
        return writing.promise
      }
      const name = () => {
        const device = auth.session(target)?.device
        return device?.deviceId ? device.display.browser?.name : undefined
      }

      const identifying = pauseCommit(resumeIdentification.promise)
      native.recognition.identify(peer, randomUUID())
      const id = native.hub.lookup(peer)!.id
      await identifying
      await report('First')
      assert.equal(auth.session(target)?.device?.deviceId, null)
      resumeIdentification.resolve()
      await expect.poll(name).toBe('First')

      const writing = pauseCommit(resumeUpdate.promise)
      await report('Second')
      await writing
      await report('First')
      assert.equal(name(), 'First')
      const secondCommit = Promise.withResolvers<void>()
      const unsubscribe = server.storage.subscribe((_old, state) => {
        const device = state.sessions[sessionHash(target)]?.device
        if (device?.deviceId && device.display.browser?.name === 'Second') secondCommit.resolve()
      })
      resumeUpdate.resolve()
      await secondCommit.promise
      unsubscribe()
      await expect.poll(name).toBe('First')
      await updates.return?.()
      await host.close()
      host = await start(profile)
      const restored = await mountHub(host.ctx)
      await recognize(host, restored, owner, actor.key)
      const offline = (await host.list(owner)).devices.find((entry) => entry.id === id)
      assert.equal(offline?.browser?.name, 'First')
      assert.deepEqual(offline?.states, [{ source: 'dsh/gateway', status: 'disconnected' }])
    } finally {
      resumeIdentification.resolve()
      resumeUpdate.resolve()
      lifetime.abort()
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'guarded device logout removes A and B, waits for transports and survives restart',
  { timeout: 30_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-logout-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const { ctx, server, origin, cookie, logout, list } = host
      const auth = server.authentication
      await auth.initialize('owner', password)
      const owner = await passwordLogin(auth)
      const target = await passwordLogin(auth)
      const offline = await passwordLogin(auth)
      const pending = await passwordLogin(auth)
      const claim = () =>
        auth.claimRemote(sessionHash(target), auth.session(target)!.securityVersion, 3)
      const visitor = await claim()
      const unrelated = await claim()
      const native = await mountHub(ctx)
      const a = await recognize(host, native, owner)
      const b = await recognize(host, native, target)
      const together = await recognize(host, native, visitor.token, b.key)
      const elsewhere = await recognize(host, native, unrelated.token)
      const offlineDevice = await recognize(host, native, offline)
      await offlineDevice.peer.dispose()
      assert.equal(b.id, together.id)
      assert.notEqual(elsewhere.id, together.id)

      const command = { requestId: randomUUID(), deviceId: b.id, confirmed: true } as const
      const badOrigin = await logout(owner, command, 'http://127.0.0.1:1')
      assert.equal(badOrigin.status, 403)
      assert.equal((await logout(visitor.token, command)).status, 401)
      assert.equal((await logout(pending, command)).status, 409)
      assert.equal((await logout(owner, { ...command, deviceId: a.id })).status, 409)
      const disallowed = await nativeHttp(origin, DEVICE_LOGOUT_PATH, {
        method: 'POST',
        cookie: cookie(owner),
        body: JSON.stringify({ ...command, confirmed: false }),
      })
      assert.equal(disallowed.status, 400)
      assert.equal((await logout(owner, { ...command, requestId: 'invalid' })).status, 400)

      const invitation = await nativeHttp(origin, DELEGATION_PATH, {
        method: 'POST',
        cookie: cookie(target),
        body: JSON.stringify({ requestId: randomUUID() }),
      })
      assert.equal(invitation.status, 200)
      const qr = new URL(JSON.parse(invitation.body).result.url)
      assert.equal(qr.origin, new URL(publicUrl).origin)
      const pairing = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
      const pair = (action: 'request' | 'status') =>
        nativeHttp(origin, `/pairing/${action}`, {
          origin: qr.origin,
          host: qr.host,
          method: 'POST',
          body: JSON.stringify(pairing),
        })
      const requested = await pair('request')
      assert.equal(requested.status, 200)
      const { pollIntervalMs } = JSON.parse(requested.body)
      assert(Number.isSafeInteger(pollIntervalMs) && pollIntervalMs > 0 && pollIntervalMs <= 5000)
      const approval = await nativeHttp(origin, DELEGATION_PATH, {
        method: 'POST',
        cookie: cookie(target),
        body: JSON.stringify({ requestId: randomUUID(), pairingId: pairing.id }),
      })
      assert.equal(approval.status, 200)
      assert.deepEqual(JSON.parse(approval.body), { result: 'approved' })

      server.register({
        kind: 'exact',
        path: '/device-logout/stream',
        handler: (_req, res) => {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write('data: ready\n\n')
        },
      })
      const stream = await nativeStream(origin, '/device-logout/stream', {
        cookie: cookie(visitor.token),
      })
      const mux = await nativeMux(origin, { cookie: cookie(target) })
      try {
        assert.equal(mux.status, 101)
        assert(mux.socket)
        const socketClosed = once(mux.socket, 'close')
        mux.socket.resume()
        const response = await logout(owner, command)
        assert.equal(response.status, 200, await response.clone().text())
        assert.deepEqual(await response.json(), { status: 'completed' })
        assert.equal(b.peer.signal.aborted, true)
        assert.equal(together.peer.signal.aborted, true)
        await Promise.all([socketClosed, stream.closed])
        assert.equal(elsewhere.peer.signal.aborted, false)
        assert.equal(auth.session(unrelated.token)?.expiresAt, unrelated.expiresAt)
        assert.equal((await nativeMux(origin, { cookie: cookie(target) })).status, 401)
        assert.equal(
          (await nativeHttp(origin, '/auth-remote/me', { cookie: cookie(visitor.token) })).status,
          401,
        )
        const revokedInvitation = await nativeHttp(origin, qr.pathname + qr.search, {
          method: 'POST',
          origin: qr.origin,
          host: qr.host,
          body: qr.hash.slice(1),
          headers: { 'content-type': 'text/plain' },
        })
        assert.equal(revokedInvitation.status, 410)
        assert.equal(revokedInvitation.headers['set-cookie'], undefined)
        await delay(pollIntervalMs)
        const revokedPairing = await pair('status')
        assert.equal(revokedPairing.status, 200)
        assert.equal(revokedPairing.headers['set-cookie'], undefined)
        assert.deepEqual(JSON.parse(revokedPairing.body), { status: 'expired' })
        assert.equal((await logout(owner, command)).status, 200)
        assert.equal((await logout(owner, { ...command, deviceId: offlineDevice.id })).status, 409)
        assert((await list(owner)).devices.some(({ id }) => id === offlineDevice.id))
        assert.equal(
          (await logout(owner, { ...command, deviceId: offlineDevice.id, requestId: randomUUID() }))
            .status,
          200,
        )
        assert.equal(auth.session(offline), null)
      } finally {
        stream.close()
        mux.socket?.destroy()
      }

      await host.close()
      host = await start(profile)
      for (const token of [target, visitor.token, offline]) {
        assert.equal(
          (await nativeHttp(host.origin, '/auth-remote/me', { cookie: cookie(token) })).status,
          401,
        )
      }
      assert.equal(
        host.server.authentication.session(unrelated.token)?.expiresAt,
        unrelated.expiresAt,
      )
      const next = await passwordLogin(host.server.authentication)
      assert.equal(
        (await nativeHttp(host.origin, '/auth-remote/me', { cookie: cookie(next) })).status,
        200,
      )
    } finally {
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'guarded logout binds the factor to one request and can retry a failed durable commit',
  { timeout: 30_000 },
  async (t) => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-factor-'))
    let host: Awaited<ReturnType<typeof start>> | undefined
    try {
      await prepareProfile(profile)
      host = await start(profile)
      let auth = host.server.authentication
      await auth.initialize('owner', password)
      const fresh = await passwordLogin(auth)
      const binding = await auth.startBinding(fresh, password)
      const step = Math.floor(Date.now() / 30_000)
      const { backupCodes } = await auth.confirmBinding(
        binding.challenge,
        totpCode(binding.secret, step - 1),
      )
      const owner = await passwordLogin(auth, backupCodes[0]!)
      const target = await passwordLogin(auth, backupCodes[1]!)
      const second = await passwordLogin(auth, backupCodes[2]!)
      await host.close()
      host = await start(profile)
      const { ctx, server, logout } = host
      auth = server.authentication
      const third = await passwordLogin(auth, backupCodes[3]!)
      const native = await mountHub(ctx)
      await recognize(host, native, owner)
      const a = await recognize(host, native, target)
      const b = await recognize(host, native, second)
      const c = await recognize(host, native, third)
      const command = { requestId: randomUUID(), deviceId: a.id, confirmed: true } as const
      assert.equal((await logout(owner, command)).status, 401)
      assert.equal((await logout(owner, { ...command, code: 'not a valid factor' })).status, 401)
      assert(auth.session(target))
      const otp = totpCode(binding.secret, step)
      assert.equal((await logout(owner, { ...command, code: otp })).status, 200)
      assert.equal(
        (await logout(owner, { ...command, deviceId: b.id, requestId: randomUUID(), code: otp }))
          .status,
        401,
      )

      const backup = { ...command, deviceId: b.id, requestId: randomUUID(), code: backupCodes[4]! }
      const fault = Reflect.get(server.storage, 'options') as StoreOptions
      let commits = 0
      fault.onStage = (stage) => {
        if (stage === 'beforeRename' && ++commits === 2) throw new Error('isolated persist failure')
      }
      const failed = await logout(owner, backup)
      assert.equal(failed.status, 503)
      assert.deepEqual(await failed.json(), { error: 'device_logout_unconfirmed' })
      assert(auth.session(second))
      assert.equal(b.peer.signal.aborted, false)
      delete fault.onStage
      assert.equal((await logout(owner, backup)).status, 429)
      await expect
        .poll(async () => (await logout(owner, backup)).status, { timeout: 2500 })
        .toBe(200)
      assert.equal(b.peer.signal.aborted, true)
      assert.equal((await logout(owner, backup)).status, 200)
      assert.equal(
        (await logout(owner, { ...backup, deviceId: c.id, requestId: randomUUID() })).status,
        401,
      )
      assert(auth.session(third))

      const incomplete = {
        ...command,
        deviceId: c.id,
        requestId: randomUUID(),
        code: backupCodes[5]!,
      }
      commits = 0
      fault.onStage = (stage) => {
        if (stage === 'beforeRename' && ++commits === 2) throw new Error('isolated persist failure')
      }
      assert.equal((await logout(owner, incomplete)).status, 503)
      delete fault.onStage
      const elapsed = performance.now.bind(performance)
      t.mock.method(performance, 'now', () => elapsed() + 60_001)
      t.mock.method(auth as unknown as { now(): number }, 'now', () => Date.now() + 60_001)
      const freshTarget = await passwordLogin(auth, backupCodes[6]!)
      assert.equal((await recognize(host, native, freshTarget, c.key)).id, c.id)
      assert.equal((await logout(owner, backup)).status, 200)
      const expired = await logout(owner, incomplete)
      assert.equal(expired.status, 401)
      assert.deepEqual(await expired.json(), { error: 'invalid_factor' })
      assert(auth.session(third))
      assert(auth.session(freshTarget))
      assert.equal((await logout(owner, { ...incomplete, code: backupCodes[7]! })).status, 200)
      assert.equal(auth.session(third), null)
      assert.equal(auth.session(freshTarget), null)
    } finally {
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test(
  'guarded logout remains unconfirmed on timeout, partial revocation and Hub unload',
  { timeout: 30_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-device-race-'))
    const released = Promise.withResolvers<void>()
    const withdrawRelease = Promise.withResolvers<void>()
    let host: Awaited<ReturnType<typeof start>> | undefined
    try {
      await prepareProfile(profile)
      host = await start(profile)
      const { ctx, server, logout } = host
      const auth = server.authentication
      await auth.initialize('owner', password)
      const owner = await passwordLogin(auth)
      const target = await passwordLogin(auth)
      const second = await passwordLogin(auth)
      const native = await mountHub(ctx)
      await recognize(host, native, owner)
      const a = await recognize(host, native, target)
      const b = await recognize(host, native, second)
      const reached = Promise.withResolvers<void>()
      const remove = native.hub.registerLogoutProvider('fixture-slow', {
        mode: 'revoke',
        ownsDevice: (id) => id === a.id,
        async revokeDevice() {
          reached.resolve()
          await released.promise
          return { state: 'partial' }
        },
        onLogoutFailed() {},
      })
      const command = { requestId: randomUUID(), deviceId: a.id, confirmed: true } as const
      const request = logout(owner, command)
      await Promise.race([
        reached.promise,
        request.then(() => assert.fail('Issuer was never invoked')),
      ])
      await expect.poll(() => a.peer.signal.aborted).toBe(true)
      const during = await passwordLogin(auth)
      const duringPeer = host.peer(during)
      native.recognition.identify(duringPeer, a.key)
      await expect.poll(() => duringPeer.signal.aborted).toBe(true)
      assert.equal(auth.session(during), null)
      assert.equal((await logout(owner, { ...command, requestId: randomUUID() })).status, 429)
      const timeout = await request
      assert.equal(timeout.status, 429)
      assert.deepEqual(await timeout.json(), { error: 'busy', retryAfter: 1 })
      released.resolve()
      await expect
        .poll(
          async () => {
            const failed = await logout(owner, command)
            if (failed.status === 503) {
              assert.deepEqual(await failed.json(), { error: 'device_logout_unconfirmed' })
            }
            return failed.status
          },
          { timeout: 4000 },
        )
        .toBe(503)
      remove()
      await expect
        .poll(async () => (await logout(owner, command)).status, { timeout: 2500 })
        .toBe(200)
      const next = await passwordLogin(auth)
      assert.equal((await recognize(host, native, next, a.key)).id, a.id)

      const withdrawing = Promise.withResolvers<void>()
      native.hub.registerLogoutProvider('fixture-withdraw', {
        mode: 'revoke',
        async ownsDevice(id) {
          if (id !== b.id) return false
          withdrawing.resolve()
          await withdrawRelease.promise
          return true
        },
        revokeDevice: () => ({ state: 'revoked' }),
        onLogoutFailed() {},
      })
      const attempt = logout(owner, { ...command, deviceId: b.id, requestId: randomUUID() })
      await Promise.race([
        withdrawing.promise,
        attempt.then(() => assert.fail('Issuer was never invoked')),
      ])
      const disposed = native.fiber.dispose()
      await expect.poll(() => ctx.get('deviceHub')).toBeUndefined()
      withdrawRelease.resolve()
      const interrupted = await attempt
      assert.equal(interrupted.status, 503)
      await disposed
      assert(auth.session(second))
      assert.equal(b.peer.signal.aborted, false)
      const absent = await logout(owner, { ...command, deviceId: b.id, requestId: randomUUID() })
      assert.equal(absent.status, 503)
      assert.deepEqual(await absent.json(), { error: 'device_hub_unavailable' })
    } finally {
      released.resolve()
      withdrawRelease.resolve()
      await host?.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)
