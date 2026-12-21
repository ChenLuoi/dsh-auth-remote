import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, type Browser, type Page } from '@playwright/test'
import type { DeviceList } from '@deepseek-ai/dsh-device-hub'
import { dshVersion } from '../../../scripts/runtime.mjs'
import { AuthService } from '../../../src/auth/service.js'
import { sessionHash } from '../../../src/auth/sessions.js'
import { requestAdmin } from '../../../src/cli/ipc-client.js'
import { AUTH_COOKIE, type MeResponse } from '../../../src/shared/auth-contract.js'
import { DAY_MS } from '../../../src/shared/delegation.js'
import { DEVICE_LOGOUT_PATH } from '../../../src/shared/device-management.js'
import type { AuthState } from '../../../src/storage/state.js'
import { AuthStateStore } from '../../../src/storage/store.js'
import {
  nativeCertificate,
  nativeCertPath,
  nativeKeyPath,
  nativeHttp,
  nativeMux,
  nativeStream,
} from '../../helpers/native-http.js'
import { packedAdmin, packedCommand, packedProfile } from '../../helpers/packed-runtime.js'
import { startForwarder } from '../../helpers/proxy.js'
import { launchBrowser, project } from '../../helpers/runtime.js'
import {
  nativeRemote,
  pairingRow,
  post as browserPost,
  primaryLogin,
  switchToPairing,
} from './browser-delegation-check.mjs'

async function portNumber() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const address = socket.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>((resolve) => socket.close(() => resolve()))
  return address.port
}

export async function checkPackedSessions(throughProxy: boolean): Promise<void> {
  const port = await portNumber()
  const publicPort = throughProxy ? await portNumber() : port
  const origin = `https://delegation-regression.test:${publicPort}`
  const address = `https://127.0.0.1:${publicPort}`
  const external = { origin, host: new URL(origin).host, servername: 'localhost' }
  const f = await packedProfile({ port, publicUrl: origin, requireTotp: false, sessionHours: 12 })
  const password = randomBytes(24).toString('base64url')
  const patch = join(f.profile, 'cordis.patch.yml')
  const admin = join(f.profile, 'auth-remote/admin.sock')
  let server: ReturnType<typeof packedCommand> | undefined
  let proxy: Awaited<ReturnType<typeof startForwarder>> | undefined
  let stream: Awaited<ReturnType<typeof nativeStream>> | undefined
  let mux: Awaited<ReturnType<typeof nativeMux>>['socket']

  const get = (path: string, cookie?: string) =>
    nativeHttp(address, path, { ...external, ...(cookie ? { cookie } : {}) })
  const post = (path: string, body: unknown, cookie?: string) =>
    nativeHttp(address, path, {
      ...external,
      method: 'POST',
      body: JSON.stringify(body),
      ...(cookie ? { cookie } : {}),
    })
  const readSession = (response: Awaited<ReturnType<typeof nativeHttp>>): MeResponse => {
    assert.equal(response.status, 200)
    return JSON.parse(response.body)
  }
  const session = async (cookie: string) => readSession(await get('/auth-remote/me', cookie))
  const pluginCookie = (response: Awaited<ReturnType<typeof nativeHttp>>) => {
    const cookies = response.headers['set-cookie']
    assert(
      cookies?.length === 1 &&
        cookies[0]?.startsWith('dsh_auth_remote=') &&
        cookies[0].includes('; Secure'),
    )
    return cookies[0].split(';', 1)[0]!
  }
  const loginOwner = () => post('/auth-remote/login', { username: 'owner', password })
  const authorize = async (owner: string, days: number, pairingId?: string) => {
    const response = await post(
      '/auth-remote/delegation',
      { requestId: randomUUID(), days, pairingId },
      owner,
    )
    assert.equal(response.status, 200)
    return JSON.parse(response.body).result
  }
  const pair = async (owner: string, days: number) => {
    const request = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
    const ticket = await post('/pairing/request', request)
    assert.equal(ticket.status, 200)
    assert.equal(await authorize(owner, days, request.id), 'approved')
    return { request, pollMs: JSON.parse(ticket.body).pollIntervalMs as number }
  }
  const claim = async ({ request, pollMs }: Awaited<ReturnType<typeof pair>>) => {
    await new Promise((resolve) => setTimeout(resolve, pollMs + 25))
    return post('/pairing/status', request)
  }
  const qr = (ticket: { url: string }) =>
    nativeHttp(address, '/?login=qr', {
      ...external,
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: new URL(ticket.url).hash.slice(1),
    })
  const waitStatus = (path: string, cookie: string, expected: number) =>
    expect.poll(async () => (await get(path, cookie)).status, { timeout: 8000 }).toBe(expected)
  const checkDuration = async (cookie: string, days: number) => {
    const view = await session(cookie)
    assert.equal(view.expiresAt - view.createdAt, days * DAY_MS)
    assert.equal(
      JSON.parse((await get('/auth-remote/delegation', cookie)).body).canAuthorize,
      false,
    )
    return view.expiresAt
  }

  try {
    const fixture = join(f.profile, 'delegation-transport.mjs')
    await copyFile(new URL('./transport.mjs', import.meta.url), fixture)
    await appendFile(
      patch,
      [
        '- id: remote-connection',
        '  config:',
        '    pairing:',
        '      pollIntervalMs: 350',
        '      requestIntervalMs: 1',
        '- insert:',
        '    - id: delegation-transport',
        `      name: ${fixture}`,
        '      inject: [webServer]',
        '',
      ].join('\n'),
    )
    if (throughProxy)
      proxy = await startForwarder({
        listenPort: publicPort,
        upstreamPort: port,
        tls: { cert: nativeCertificate, key: await readFile(nativeKeyPath) },
      })
    const start = async () => {
      server = packedCommand(
        f.home,
        [
          'web',
          '--no-open',
          '--port',
          String(port),
          ...(!throughProxy ? ['--tls-cert', nativeCertPath, '--tls-key', nativeKeyPath] : []),
        ],
        f.cwd,
      )
      await expect
        .poll(
          async () => {
            if (server!.child.exitCode !== null) return -1
            return get('/auth-remote/ready').then(
              (res) => res.status,
              () => 0,
            )
          },
          { timeout: 25000 },
        )
        .toBe(200)
    }
    await start()
    await requestAdmin(admin, { version: 1, command: 'init', username: 'owner', password })
    const owner = pluginCookie(await loginOwner())
    const initial = await session(owner)
    assert.equal(initial.expiresAt - initial.createdAt, 12 * 3_600_000)
    const issued = []
    for (const days of throughProxy ? [1, 3, 7] : [7]) {
      const invite = await authorize(owner, days)
      const scanned = await qr(invite)
      assert.equal(scanned.status, 204)
      const paired = await claim(await pair(owner, days))
      assert.equal(JSON.parse(paired.body).status, 'completed')
      for (const cookie of [pluginCookie(scanned), pluginCookie(paired)])
        issued.push({ cookie, expiresAt: await checkDuration(cookie, days) })
    }
    const first = issued[0]!
    const surviving = issued.at(-1)!
    assert.equal((await get('/index.html', surviving.cookie)).status, 200)
    const streamOptions = { ...external, cookie: first.cookie }
    const checkPrivateCarrier = (await get('/index.html', 'dsh-remote-test=untrusted')).status
    assert.equal(checkPrivateCarrier, 401)
    assert.equal((await post('/connect', {})).status, 403)

    if (throughProxy) {
      // The listener can briefly return 503 or disconnect, which the proxy reports as 502.
      const reloading = (status: number) => status === 502 || status === 503
      const expiryDuringReload = async (cookie: string) => {
        const response = await get('/auth-remote/me', cookie)
        return reloading(response.status) ? 0 : readSession(response).expiresAt
      }
      const originalPatch = await readFile(patch, 'utf8')
      await writeFile(patch, originalPatch.replace('sessionHours: 12', 'sessionHours: 1'))
      await expect.poll(() => expiryDuringReload(owner)).toBe(initial.createdAt + 3_600_000)
      await writeFile(patch, originalPatch.replace('sessionHours: 12', 'sessionHours: 24'))
      await expect
        .poll(
          async () => {
            const response = await loginOwner()
            if (reloading(response.status)) return 0
            assert.equal(response.status, 200)
            return (await expiryDuringReload(pluginCookie(response))) - Date.now()
          },
          { timeout: 9000 },
        )
        .toBeGreaterThan(23 * 3_600_000)
      for (const row of issued) assert.equal((await session(row.cookie)).expiresAt, row.expiresAt)

      const pendingInvite = await authorize(owner, 3)
      const pendingPair = await pair(owner, 3)
      assert.equal((await post('/__provider/session-near-expiry', {}, owner)).status, 204)
      const lastPair = pluginCookie(await claim(await pair(owner, 7)))
      const absoluteExpiry = await checkDuration(lastPair, 7)
      await waitStatus('/auth-remote/me', owner, 401)
      assert.equal((await qr(pendingInvite)).status, 410)
      assert.equal(JSON.parse((await claim(pendingPair)).body).status, 'expired')
      assert.equal((await session(lastPair)).expiresAt, absoluteExpiry)

      assert.equal(JSON.parse(await packedAdmin(f.home, 'status')).online, true)
      await server!.stop()
      assert.equal(JSON.parse(await packedAdmin(f.home, 'status')).online, false)
      await start()
      assert.equal((await session(lastPair)).expiresAt, absoluteExpiry)
      for (const row of issued) assert.equal((await session(row.cookie)).expiresAt, row.expiresAt)
    }

    stream = await nativeStream(address, '/__provider/stream', streamOptions)
    const socket = await nativeMux(address, streamOptions)
    assert.equal(socket.status, 101)
    mux = socket.socket!
    mux.resume()
    let sseClosed = false
    let muxClosed = false
    const closed = once(mux, 'close').then(() => {
      muxClosed = true
    })
    const endStream = stream.closed.then(() => {
      sseClosed = true
    })
    assert.equal((await post('/__provider/session-near-expiry', {}, first.cookie)).status, 204)
    await waitStatus('/auth-remote/me', first.cookie, 401)
    await Promise.race([
      Promise.all([closed, endStream]),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(new Error(`B expiry transport close status SSE=${sseClosed} mux=${muxClosed}`)),
          7000,
        ).unref(),
      ),
    ])
    assert.equal((await get('/index.html', first.cookie)).status, 401)
    assert.equal((await nativeMux(address, streamOptions)).status, 401)
    assert.equal((await session(surviving.cookie)).expiresAt, surviving.expiresAt)
  } finally {
    mux?.destroy()
    stream?.close()
    try {
      await proxy?.close()
      await server?.stop()
    } finally {
      await f.cleanup()
    }
  }
}

async function deviceDirectory(page: Page): Promise<DeviceList | null> {
  try {
    return await page.evaluate(() => {
      const address = 'dsh-resource://device-hub/devices'
      const browser = window as any
      const resources = browser.__authRemoteContext?.get('resources')
      if (!resources) return null
      if (!browser.__authRemoteLifecycleResource) {
        const lifetime = new AbortController()
        browser.__authRemoteLifecycleResource = lifetime
        resources.pin(address, lifetime.signal)
      }
      const result = resources.source(address).getSnapshot()
      return result.status === 'live' ? result.value : null
    })
  } catch (error) {
    // Native QR and pairing exchanges replace the document as they enter DSH.
    if (
      error instanceof Error &&
      /Execution context was destroyed|Cannot find context with specified id/u.test(error.message)
    )
      return null
    throw error
  }
}

export async function checkDeviceLifecycle(setPhase: (phase: string) => void): Promise<void> {
  const port = await portNumber()
  const origin = `https://native.test:${port}`
  const address = `https://127.0.0.1:${port}`
  const external = { origin, host: new URL(origin).host, servername: 'localhost' }
  const launchArgs = ['--no-proxy-server', '--host-resolver-rules=MAP native.test 127.0.0.1']
  const f = await packedProfile(
    { publicUrl: origin, port, sessionHours: 12, requireTotp: false },
    true,
  )
  const password = randomBytes(24).toString('base64url')
  const file = join(f.profile, 'auth-remote/auth-state.json')
  const patch = join(f.profile, 'cordis.patch.yml')
  let host: ReturnType<typeof packedCommand> | undefined
  let desktop: Browser | undefined
  let devices: Browser | undefined
  let stream: Awaited<ReturnType<typeof nativeStream>> | undefined
  let mux: Awaited<ReturnType<typeof nativeMux>>['socket']

  const call = (path: string, token?: string, body?: unknown) =>
    nativeHttp(address, path, {
      ...external,
      ...(token ? { cookie: `${AUTH_COOKIE}=${token}` } : {}),
      ...(body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  const me = async (token: string): Promise<MeResponse> => {
    const result = await call('/auth-remote/me', token)
    assert.equal(result.status, 200)
    return JSON.parse(result.body)
  }
  const tokenOf = async (page: Page) => {
    const current = async () =>
      (await page.context().cookies(origin)).find(({ name }) => name === AUTH_COOKIE)
    await expect.poll(async () => (await current()) !== undefined).toBe(true)
    const cookie = await current()
    assert(cookie?.secure && cookie.httpOnly)
    return cookie.value
  }
  const state = async (): Promise<AuthState> => JSON.parse(await readFile(file, 'utf8'))
  const persisted = async (token: string) => (await state()).sessions[sessionHash(token)]
  const recognize = async (page: Page) => {
    await page.waitForFunction(() => !!(window as any).__authRemoteContext, undefined, {
      timeout: 20_000,
    })
    let id: DeviceList['currentDeviceId'] = null
    await expect
      .poll(
        async () => {
          id = (await deviceDirectory(page))?.currentDeviceId ?? null
          return id
        },
        { timeout: 20_000 },
      )
      .not.toBeNull()
    return id!
  }
  const start = async () => {
    host = packedCommand(
      f.home,
      [
        'web',
        '--no-open',
        '--port',
        String(port),
        '--tls-cert',
        nativeCertPath,
        '--tls-key',
        nativeKeyPath,
      ],
      f.cwd,
    )
    await expect
      .poll(
        () =>
          call('/auth-remote/ready').then(
            ({ status }) => status,
            () => 0,
          ),
        {
          timeout: 25_000,
        },
      )
      .toBe(200)
  }
  const open = async (browser: Browser, url = origin, token?: string) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' })
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await context.addInitScript({
      path: new URL('../liveshare-client-observer.js', import.meta.url).pathname,
    })
    if (token)
      await context.addCookies([
        { name: AUTH_COOKIE, value: token, url: origin, secure: true, httpOnly: true },
      ])
    const page = await context.newPage()
    await page.goto(url, { waitUntil: 'commit' })
    return page
  }
  const invite = async (owner: Page) => {
    const result = await browserPost(owner, 'delegation', { requestId: randomUUID(), days: 7 })
    assert.equal(result.status, 200)
    return result.value.result.url as string
  }

  try {
    setPhase('migrating the isolated profile without assigning a device to the old session')
    const store = await AuthStateStore.open(f.profile)
    const auth = new AuthService(store, { requireTotp: false, sessionHours: 12 })
    let legacyToken: string
    try {
      await auth.initialize('owner', password)
      const login = await auth.login('owner', password)
      assert(login.kind === 'session')
      legacyToken = login.token
    } finally {
      auth.dispose()
      await store.close()
    }
    const before = await state()
    const sessions = Object.fromEntries(
      Object.entries(before.sessions).map(([hash, { device: _device, ...session }]) => [
        hash,
        session,
      ]),
    )
    const v2 = JSON.stringify({ ...before, schemaVersion: 2, sessions }) + '\n'
    await writeFile(file, v2)
    const transport = join(f.profile, 'delegation-transport.mjs')
    await copyFile(new URL('./transport.mjs', import.meta.url), transport)
    await appendFile(
      patch,
      `- id: remote-connection\n  config:\n    pairing:\n      pollIntervalMs: 400\n      requestIntervalMs: 1\n- insert:\n    - id: delegation-transport\n      name: ${transport}\n      inject: [webServer]\n`,
    )
    const enabled = await readFile(patch, 'utf8')
    await start()
    assert.equal(
      (await readFile(join(f.profile, 'auth-remote/auth-state.v2.json'), 'utf8')) === v2,
      true,
    )
    assert.equal((await persisted(legacyToken))?.device, null)

    desktop = await launchBrowser(launchArgs)
    devices = await launchBrowser(launchArgs)
    const legacy = await open(desktop, origin, legacyToken)
    const owner = await open(desktop)
    await primaryLogin(owner, password, undefined)
    const ownerToken = await tokenOf(owner)
    const ownerId = await recognize(owner)
    await nativeRemote(owner)
    assert.equal((await me(ownerToken)).activeSessions, 2)
    await expect.poll(async () => (await deviceDirectory(legacy))?.devices.length).toBe(1)
    assert.equal((await deviceDirectory(legacy))?.currentDeviceId, null)

    setPhase('identifying separate QR and approved pairing sessions')
    const qr = await open(devices, await invite(owner))
    await qr.waitForURL(
      (url) => url.origin === origin && url.pathname === '/' && !url.search && !url.hash,
    )
    const qrToken = await tokenOf(qr)
    const qrId = await recognize(qr)
    const pairing = await open(devices)
    await switchToPairing(pairing)
    const request = await pairingRow(owner, pairing)
    await request.getByRole('button', { name: 'Approve', exact: true }).click()
    const approval = owner.getByRole('dialog', { name: 'Approve device', exact: true })
    await approval.getByLabel('Access duration', { exact: true }).selectOption('1')
    await approval.locator('button[type=submit]').click()
    await pairing.waitForURL((url) => url.pathname === '/')
    const pairedToken = await tokenOf(pairing)
    const pairedId = await recognize(pairing)
    assert.equal(new Set([ownerId, qrId, pairedId]).size, 3)
    const claimed = await me(pairedToken)
    assert.equal(claimed.expiresAt - claimed.createdAt, DAY_MS)
    assert.equal((await me(qrToken)).expiresAt - (await me(qrToken)).createdAt, 7 * DAY_MS)
    for (const page of [qr, pairing]) assert.equal((await deviceDirectory(page))?.devices.length, 1)
    assert.equal(
      (
        await call(DEVICE_LOGOUT_PATH, legacyToken, {
          deviceId: qrId,
          requestId: randomUUID(),
          confirmed: true,
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await call(DEVICE_LOGOUT_PATH, ownerToken, {
          deviceId: '00000000-0000-8000-8000-000000000000',
          requestId: randomUUID(),
          confirmed: true,
        })
      ).status,
      404,
    )

    setPhase('associating multiple tabs and two distinct sessions with one native device')
    const qrContext = qr.context()
    const another = await qrContext.newPage()
    await another.goto(origin, { waitUntil: 'commit' })
    assert.equal((await recognize(another)) === qrId && (await tokenOf(another)) === qrToken, true)
    assert.equal((await me(ownerToken)).activeSessions, 4)
    await qrContext.clearCookies({ name: AUTH_COOKIE })
    await another.goto(origin, { waitUntil: 'commit' })
    await primaryLogin(another, password, undefined)
    const secondToken = await tokenOf(another)
    assert.equal(secondToken !== qrToken && (await recognize(another)) === qrId, true)
    assert.equal((await persisted(secondToken))?.device?.deviceId === qrId, true)
    assert.equal((await persisted(qrToken))?.device?.deviceId === qrId, true)
    assert.equal((await me(ownerToken)).activeSessions, 5)
    await expect.poll(async () => (await deviceDirectory(owner))?.devices.length).toBe(3)
    await expect
      .poll(async () =>
        (await deviceDirectory(owner))?.devices.every(({ states }) =>
          states.some(({ source, status }) => source === 'dsh/gateway' && status === 'live'),
        ),
      )
      .toBe(true)
    const review = join(project, '.cache', 'ui-review', dshVersion, 'device-lifecycle')
    await mkdir(review, { recursive: true })
    await owner
      .locator('[data-auth-remote-device-management]')
      .screenshot({ path: join(review, 'owner-directory.png') })
    await nativeRemote(pairing)
    await pairing
      .locator('[data-auth-remote-device-management]')
      .screenshot({ path: join(review, 'paired-device.png') })

    setPhase('restoring offline rows and reusing credentials after a cold Host start')
    await qr.close()
    await another.close()
    await expect
      .poll(
        async () => (await deviceDirectory(owner))?.devices.find(({ id }) => id === qrId)?.states,
      )
      .toEqual([{ source: 'dsh/gateway', status: 'disconnected' }])
    await host!.stop()
    await start()
    await Promise.all([owner.reload(), pairing.reload(), legacy.reload()])
    assert.equal((await recognize(owner)) === ownerId, true)
    assert.equal((await recognize(pairing)) === pairedId, true)
    await expect
      .poll(
        async () => (await deviceDirectory(owner))?.devices.find(({ id }) => id === qrId)?.states,
      )
      .toEqual([{ source: 'dsh/gateway', status: 'disconnected' }])
    assert.equal((await me(pairedToken)).expiresAt, claimed.expiresAt)
    assert.equal((await persisted(legacyToken))?.device, null)

    const qrHeader = { ...external, cookie: `${AUTH_COOKIE}=${qrToken}` }
    const write = '/plugins/public/echo'
    assert.equal((await call(write, qrToken, { message: 'verified write' })).status, 200)

    setPhase('reloading settings and withdrawing the Hub without changing business admission')
    const reloaded = enabled.replace('sessionHours: 12', 'sessionHours: 10')
    assert.notEqual(reloaded, enabled)
    await writeFile(patch, reloaded)
    await expect
      .poll(async () => (await me(ownerToken)).expiresAt - (await me(ownerToken)).createdAt, {
        timeout: 15_000,
      })
      .toBe(10 * 3_600_000)
    assert.equal((await me(pairedToken)).expiresAt, claimed.expiresAt)
    await writeFile(patch, reloaded + '- id: device-hub\n  disabled: true\n')
    await expect
      .poll(async () => (await me(ownerToken)).deviceManagement, { timeout: 15_000 })
      .toBeUndefined()
    assert.equal((await call('/index.html', qrToken)).status, 200)
    const whileWithdrawn = await nativeStream(address, '/__provider/stream', qrHeader)
    whileWithdrawn.close()
    const bus = await nativeMux(address, qrHeader)
    try {
      assert.equal(bus.status, 101)
    } finally {
      bus.socket?.destroy()
    }
    await writeFile(patch, reloaded)
    await expect
      .poll(async () => (await me(ownerToken)).deviceManagement?.canLogout, { timeout: 20_000 })
      .toBe(true)
    await expect
      .poll(async () => (await deviceDirectory(owner))?.devices.length, { timeout: 20_000 })
      .toBe(3)

    setPhase('revoking the target device and closing its established transports')
    stream = await nativeStream(address, '/__provider/stream', qrHeader)
    const upgraded = await nativeMux(address, qrHeader)
    assert.equal(upgraded.status, 101)
    assert(upgraded.socket)
    mux = upgraded.socket
    mux.resume()
    let streamClosed = false
    let muxClosed = false
    const transportClosed = Promise.all([
      stream.closed.then(() => {
        streamClosed = true
      }),
      once(mux, 'close').then(() => {
        muxClosed = true
      }),
    ])
    const command = { deviceId: qrId, requestId: randomUUID(), confirmed: true }
    assert.equal((await call(DEVICE_LOGOUT_PATH, ownerToken, command)).status, 200)
    await expect.poll(() => streamClosed && muxClosed).toBe(true)
    await transportClosed
    for (const revoked of [qrToken, secondToken]) {
      assert.equal((await call('/index.html', revoked)).status, 401)
      assert.equal((await call(write, revoked, { message: 'revoked write' })).status, 401)
      assert.equal(await persisted(revoked), undefined)
    }
    assert.equal((await nativeMux(address, qrHeader)).status, 401)
    await assert.rejects(
      nativeStream(address, '/__provider/stream', qrHeader),
      /native stream status 401/u,
    )
    assert.equal((await me(pairedToken)).expiresAt, claimed.expiresAt)
    const relogin = await qrContext.newPage()
    await relogin.goto(origin, { waitUntil: 'commit' })
    await primaryLogin(relogin, password, undefined)
    const replacement = await tokenOf(relogin)
    assert(await recognize(relogin))
    assert.equal((await call(write, replacement, { message: 'restored write' })).status, 200)

    setPhase('checking offline approval, single sign-out and global revocation')
    const offlineInvite = await invite(owner)
    await owner.close()
    await expect
      .poll(
        async () =>
          (await deviceDirectory(legacy))?.devices.find(({ id }) => id === ownerId)?.states,
      )
      .toEqual([{ source: 'dsh/gateway', status: 'disconnected' }])
    const offlineClaim = await open(devices, offlineInvite)
    await offlineClaim.waitForURL((url) => url.pathname === '/' && !url.search && !url.hash)
    const offlineToken = await tokenOf(offlineClaim)
    const offlineExpiry = (await me(offlineToken)).expiresAt
    const outstanding = await call('/auth-remote/delegation', ownerToken, {
      requestId: randomUUID(),
      days: 3,
    })
    assert.equal(outstanding.status, 200)
    const pending = new URL(JSON.parse(outstanding.body).result.url)
    assert.equal((await call('/auth-remote/logout', ownerToken, {})).status, 200)
    const expired = await nativeHttp(address, pending.pathname + pending.search, {
      ...external,
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: pending.hash.slice(1),
    })
    assert.equal(expired.status, 410)
    assert.equal(expired.headers['set-cookie'], undefined)
    assert.equal((await me(offlineToken)).expiresAt, offlineExpiry)
    assert.equal((await me(pairedToken)).expiresAt, claimed.expiresAt)
    assert.equal(
      (await call('/auth-remote/revoke-sessions', legacyToken, { password })).status,
      200,
    )
    for (const token of [legacyToken, pairedToken, offlineToken, replacement])
      assert.equal((await call('/auth-remote/me', token)).status, 401)
    assert.equal(Object.keys((await state()).sessions).length, 0)
  } finally {
    mux?.destroy()
    stream?.close()
    await desktop?.close()
    await devices?.close()
    await host?.stop()
    await f.cleanup()
  }
}
