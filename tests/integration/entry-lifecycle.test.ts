import assert from 'node:assert/strict'
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { IncomingMessage, request as httpRequest } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context, symbols } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { AuthRemoteWebServer } from '../../src/index.js'
import type { AuthConfig, WebStartupConfig } from '../../src/config.js'
import { AUTH_COOKIE } from '../../src/shared/auth-contract.js'
import { mountProviderServices } from '../helpers/provider-sdk.js'

function request(port: number, host: string, path = '/auth-remote/ready', cookie?: string) {
  return new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port, path, headers: { host, cookie: cookie ?? '' } },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

function response(port: number, host: string, path: string, headers: Record<string, string> = {}) {
  return new Promise<{
    status: number
    headers: Record<string, string | string[] | undefined>
    body: string
  }>((resolve, reject) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port, path, headers: { host, ...headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function fixture(
  input: AuthConfig,
  startup: WebStartupConfig = { port: 0 },
  registerNativeListeners?: (ctx: Context) => void,
) {
  const profile = await mkdtemp(join(tmpdir(), 'auth-remote-entry-'))
  const ctx = new Context()
  ctx.provide('profileContext', { dir: profile, name: 'web' } as never)
  ctx.provide('webStartup', startup as never)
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
    registerNativeListeners?.(ctx)
    await ctx.plugin(AuthRemoteWebServer, input)
    await ctx.fiber.await()
    const server = ctx.webServer as AuthRemoteWebServer
    const connection = await ctx.plugin(Connection, {
      trustedHosts: [...server.connectionTrustedHosts],
    })
    await mountProviderServices(ctx, server)
    return {
      ctx,
      server,
      connection,
      async cleanup() {
        await ctx.fiber.dispose()
        await rm(profile, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(profile, { recursive: true, force: true })
    throw error
  }
}

test('provider guards run before existing HTTP and upgrade listeners after Connection reload', async () => {
  const path = '/api/precedence'
  let httpCalls = 0
  let upgradeCalls = 0
  const f = await fixture({}, { port: 0 }, (ctx) => {
    ctx.on('webserver/request', (req, res, next) => {
      if (req.url !== path) return next()
      httpCalls++
      res.writeHead(204).end()
    })
    ctx.on('webserver/upgrade', (_req, socket) => {
      upgradeCalls++
      socket.end()
    })
  })
  const { server, ctx } = f
  const host = `127.0.0.1:${server.port}`
  async function upgrade() {
    const req = new IncomingMessage(new Socket())
    req.url = '/ws'
    req.method = 'GET'
    req.rawHeaders = ['Host', host, 'Origin', `http://${host}`]
    const stream = new PassThrough()
    let data = ''
    stream.on('data', (chunk: Buffer) => {
      data += chunk.toString()
    })
    await ctx.waterfall(
      server,
      'webserver/upgrade',
      req,
      stream,
      Buffer.alloc(0),
      undefined,
      async () => {
        assert.fail('anonymous upgrade entered native dispatch')
      },
    )
    stream.destroy()
    req.socket.destroy()
    return data
  }
  try {
    const password = 'provider precedence test password'
    await server.authentication.initialize('alice', password)
    const session = await server.authentication.login('alice', password)
    assert(session.kind === 'session')
    const cookie = `${AUTH_COOKIE}=${session.token}`
    assert.equal(await request(server.port, host, path), 401)
    assert.match(await upgrade(), /^HTTP\/1\.1 401 /u)
    assert.equal(await request(server.port, host, path, cookie), 204)

    await f.connection.dispose()
    assert.equal(await request(server.port, host, path, cookie), 503)
    assert.match(await upgrade(), /^HTTP\/1\.1 503 /u)
    await ctx.plugin(Connection, { trustedHosts: [...server.connectionTrustedHosts] })
    await ctx.fiber.await()
    assert.equal(await request(server.port, host, path), 401)
    assert.match(await upgrade(), /^HTTP\/1\.1 401 /u)
    assert.equal(await request(server.port, host, path, cookie), 204)
    assert.equal(httpCalls, 2)
    assert.equal(upgradeCalls, 0)
  } finally {
    await f.cleanup()
  }
})

test('CLI public URL replaces file authority everywhere while retaining authenticated loopback', async () => {
  const f = await fixture(
    { publicUrl: 'https://old.example', preserveOriginPaths: ['/api'] },
    { port: 0, publicUrl: 'http://final.example:8080/' },
  )
  try {
    assert.equal(f.server.publicUrl, 'http://final.example:8080/')
    assert.deepEqual(f.server.connectionTrustedHosts, [
      `127.0.0.1:${f.server.port}`,
      'final.example:8080',
    ])
    assert.equal(await request(f.server.port, 'final.example:8080'), 200)
    assert.equal(await request(f.server.port, 'old.example'), 403)
    assert.equal(await request(f.server.port, `127.0.0.1:${f.server.port}`), 200)
    assert.equal(await request(f.server.port, 'final.example:8080', '/api/private'), 401)
    const password = 'provider entry test password'
    await f.server.authentication.initialize('alice', password)
    const session = await f.server.authentication.login('alice', password)
    assert.equal(session.kind, 'session')
    const cookie = `dsh_auth_remote=${session.token}`
    const path = '/api/entry-probe'
    f.server.register({
      kind: 'exact',
      path,
      handler: (_req, res, peer) =>
        res.writeHead(peer?.principal.kind === 'owner' ? 204 : 500).end(),
    })
    assert.equal(await request(f.server.port, 'final.example:8080', path), 401)
    assert.equal(await request(f.server.port, 'final.example:8080', path, cookie), 204)
    await f.connection.dispose()
    assert.equal(await request(f.server.port, 'final.example:8080'), 503)
    assert.equal(await request(f.server.port, 'final.example:8080', path, cookie), 503)
    await f.ctx.plugin(Connection, { trustedHosts: ['final.example:8080'] })
    await f.ctx.fiber.await()
    assert.equal(await request(f.server.port, 'final.example:8080'), 200)
    assert.equal(await request(f.server.port, 'final.example:8080', path, cookie), 204)
  } finally {
    await f.cleanup()
  }
})

test('native origin uses publicUrl before and after the listener is finalized', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'auth-remote-entry-'))
  const ctx = new Context()
  ctx.provide('profileContext', { dir: profile, name: 'web' } as never)
  ctx.provide('webStartup', { host: '127.0.0.1', port: 0 } as never)
  try {
    const server = new AuthRemoteWebServer(ctx, { publicUrl: 'https://public.example:442/' })
    assert.throws(() => server.publicUrl, /listener entry is not finalized/u)
    assert.throws(() => server.getOrigin(), /listener entry is not finalized/u)
  } finally {
    await ctx.fiber.dispose()
    await rm(profile, { recursive: true, force: true })
  }
  const f = await fixture({ publicUrl: 'https://public.example:442/' })
  try {
    assert.equal(f.server.publicUrl, 'https://public.example:442/')
    assert.equal(f.server.getOrigin(), 'https://public.example:442')
    assert.notEqual(f.server.getOrigin(), `http://127.0.0.1:${f.server.port}`)
  } finally {
    await f.cleanup()
  }
})

test('authenticated MCP OAuth callback navigation reaches a native request listener', async () => {
  const f = await fixture({ publicUrl: 'https://public.example:442' })
  try {
    const password = 'mcp oauth callback password'
    await f.server.authentication.initialize('alice', password)
    const login = await f.server.authentication.login('alice', password)
    assert.equal(login.kind, 'session')
    if (login.kind !== 'session') throw new Error('Expected full session')
    const cookie = `${AUTH_COOKIE}=${login.token}`
    const path = `/mcp/oauth/callback/${'a'.repeat(64)}`
    const navigation = {
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    }
    let callbacks = 0
    const remove = f.ctx.on('webserver/request', async (req, res, next) => {
      const url = new URL(req.url ?? '/', `https://${req.headers.host}`)
      if (url.pathname !== path) return next()
      callbacks += 1
      res.writeHead(200, { 'content-type': 'text/plain' }).end('native callback')
    })
    try {
      for (const fetchSite of ['same-site', 'cross-site']) {
        const answer = await response(f.server.port, 'public.example:442', path, {
          ...navigation,
          'sec-fetch-site': fetchSite,
          cookie,
        })
        assert.equal(answer.status, 200, fetchSite)
        assert.equal(answer.body, 'native callback')
        const anonymous = await response(f.server.port, 'public.example:442', path, {
          ...navigation,
          'sec-fetch-site': fetchSite,
        })
        assert.equal(anonymous.status, 302, fetchSite)
        assert.equal(
          (
            await response(f.server.port, 'other.example:442', path, {
              ...navigation,
              'sec-fetch-site': fetchSite,
              cookie,
            })
          ).status,
          403,
          fetchSite,
        )
        const ordinary = await response(f.server.port, 'public.example:442', '/page', {
          ...navigation,
          'sec-fetch-site': fetchSite,
          cookie,
        })
        assert.equal(ordinary.status, 403, fetchSite)
        assert.equal(ordinary.body, '{"error":"invalid_origin"}')
      }
      assert.equal(callbacks, 2)
    } finally {
      remove()
    }
  } finally {
    await f.cleanup()
  }
})

test('installed app launch navigation reaches the root and sign-in paths', async () => {
  const f = await fixture({ publicUrl: 'https://public.example:442' })
  try {
    const password = 'installed app launch password'
    await f.server.authentication.initialize('alice', password)
    const login = await f.server.authentication.login('alice', password)
    assert.equal(login.kind, 'session')
    if (login.kind !== 'session') throw new Error('Expected full session')
    const cookie = `${AUTH_COOKIE}=${login.token}`
    const navigation = {
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    }
    f.server.registerFallback({
      resource: async () => new Response('app shell', { headers: { 'content-type': 'text/html' } }),
    })
    for (const fetchSite of ['same-site', 'cross-site']) {
      const root = await response(f.server.port, 'public.example:442', '/', {
        ...navigation,
        'sec-fetch-site': fetchSite,
        cookie,
      })
      assert.equal(root.status, 200, `${fetchSite}: ${root.body}`)
      assert.equal(root.body, 'app shell')
      const anonymousRoot = await response(f.server.port, 'public.example:442', '/', {
        ...navigation,
        'sec-fetch-site': fetchSite,
      })
      assert.equal(anonymousRoot.status, 302, fetchSite)
      assert.match(String(anonymousRoot.headers?.location ?? ''), /\/auth-remote\/login/u)
      const signIn = await response(f.server.port, 'public.example:442', '/auth-remote/login', {
        ...navigation,
        'sec-fetch-site': fetchSite,
      })
      assert.equal(signIn.status, 200, `${fetchSite}: ${signIn.body}`)
      assert.match(signIn.body, /<title>Sign in<\/title>/u)
      const ordinary = await response(f.server.port, 'public.example:442', '/page', {
        ...navigation,
        'sec-fetch-site': fetchSite,
        cookie,
      })
      assert.equal(ordinary.status, 403, fetchSite)
      assert.equal(ordinary.body, '{"error":"invalid_origin"}')
    }
  } finally {
    await f.cleanup()
  }
})

async function syntheticHost(
  version: string,
  { connectionVersion = version, resource = true } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'auth-remote-future-'))
  const ctx = new Context()
  const fixture = async () => {
    await mkdir(join(dir, 'dist'))
    await copyFile(new URL('../../dist/index.js', import.meta.url), join(dir, 'dist/index.js'))
    const anchor = join(dir, 'package.json')
    await copyFile(new URL('../../package.json', import.meta.url), anchor)
    await mkdir(join(dir, 'node_modules/@deepseek-ai'), { recursive: true })
    for (const dep of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', 'semver'])
      await symlink(
        join(import.meta.dirname, '../../node_modules', dep),
        join(dir, 'node_modules', dep),
      )
    for (const [name, release] of [
      ['@deepseek-ai/dsh-host-webserver', version],
      ['@deepseek-ai/dsh-client-connection', connectionVersion],
    ]) {
      const root = join(dir, 'node_modules', name!)
      await mkdir(root)
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({
          name,
          version: release,
          type: 'module',
          exports: { '.': './index.js', './package.json': './package.json' },
        }),
      )
    }
    const webServer = await readFile(
      new URL('../fixtures/future-dsh-webserver.mjs', import.meta.url),
      'utf8',
    )
    await writeFile(
      join(dir, 'node_modules/@deepseek-ai/dsh-host-webserver/index.js'),
      resource ? webServer : webServer.replace('  readResource() {}', ''),
    )
    ctx.provide('profileContext', { dir, installAnchor: anchor, name: 'web' } as never)
    ctx.provide('webStartup', { port: 0 } as never)
    const { AuthRemoteWebServer: Entry } = await import(
      pathToFileURL(join(dir, 'dist/index.js')).href
    )
    return {
      ctx,
      start: () => ctx.plugin(Entry, { publicUrl: 'https://future.example' }),
      async close() {
        await ctx.fiber.dispose()
        await rm(dir, { recursive: true, force: true })
      },
    }
  }
  try {
    return await fixture()
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

class RemoteTickets {
  state(_id: string) {}
  cancel(_id: string) {}
  consume(_token: string) {}
}

class NativePairing {
  records = new Map()
  poll(_id: string, _secret: string, _authority: string, _cancel: boolean, _issue: Function) {}
}

class NativeRemote {
  tickets = new RemoteTickets()
  pairing = new NativePairing()
  create() {}
  cancel(_id: string) {}
  status(_id: string) {}
  loginUrl() {}
  pairingRequests(_signal: AbortSignal) {}
  decidePairing(_id: string, _decision: string, _signal: AbortSignal) {}
}

function provideSyntheticConnection(ctx: Context, missing?: 'provider' | 'createPeer' | 'remote') {
  let legacyCalls = 0
  let provider: ((request: unknown) => unknown) | undefined
  let peer: { signal: AbortSignal } | undefined
  class Registry {
    authenticate(request: unknown) {
      const peer = provider?.(request)
      return peer ? { peer } : { rejection: 401 }
    }
  }
  const registry = new Registry()
  const authentication = {
    [symbols.original]: registry,
    authenticate: (request: unknown) => registry.authenticate(request),
    register(value: { authenticate: typeof provider }) {
      provider = value.authenticate
      return async () => {
        provider = undefined
      }
    },
  }
  const legacy = () => {
    legacyCalls++
  }
  const remote = new NativeRemote()
  if (missing === 'remote') Object.defineProperty(remote.pairing, 'poll', { value: undefined })
  ctx.provide('remoteConnection', { [symbols.original]: remote } as never)
  ctx.provide('typertGateway', { invoke() {} } as never)
  ctx.provide('connection', {
    authentication: missing === 'provider' ? undefined : authentication,
    createPeer:
      missing === 'createPeer'
        ? undefined
        : ({ principal }: { principal: object }) => {
            const lifetime = new AbortController()
            const created = {
              principal,
              signal: lifetime.signal,
              async dispose() {
                lifetime.abort()
              },
            }
            peer = created
            return created
          },
    authenticatedUrl: legacy,
    authorizeIndex: legacy,
    requestRejection: legacy,
  } as never)
  return {
    provideRegistry: () => ctx.provide('connection.authentication', authentication as never),
    get providerMounted() {
      return provider !== undefined
    },
    get peer() {
      return peer
    },
    get legacyCalls() {
      return legacyCalls
    },
    remote,
  }
}

for (const version of ['0.3.0-rc.1', '1.0.0']) {
  test(`synthetic DSH ${version} mounts provider and closes a live response on dependency loss`, async () => {
    const f = await syntheticHost(version)
    try {
      await f.start().await()
      const server = f.ctx.webServer as AuthRemoteWebServer
      const port = server.port
      const host = 'future.example'
      const connection = provideSyntheticConnection(f.ctx)
      await f.ctx.fiber.await()
      assert.equal(await request(port, host), 503)
      assert.equal(await request(port, host, '/api/stream'), 503)
      assert.deepEqual(server.connectionTrustedHosts, [`127.0.0.1:${port}`, host])

      const withdraw = connection.provideRegistry()
      await f.ctx.fiber.await()
      assert.equal(await request(port, host), 200)
      assert.equal(await request(port, host, '/api/stream'), 401)
      const password = 'synthetic provider test password'
      await server.authentication.initialize('owner', password)
      const login = await server.authentication.login('owner', password)
      assert.equal(login.kind, 'session')
      if (login.kind !== 'session') throw new Error('Expected a password session')
      const cookie = `dsh_auth_remote=${login.token}`
      const stream = '/api/stream'
      server.register({
        kind: 'exact',
        path: stream,
        handler(req, res) {
          assert.equal(req.headers.host, host)
          assert.equal(req.headers.cookie, cookie)
          res.writeHead(200).write('open')
        },
      })
      const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        const req = httpRequest(
          { hostname: '127.0.0.1', port, path: stream, headers: { host, cookie } },
          resolve,
        )
        req.on('error', reject).end()
      })
      assert.equal(response.statusCode, 200)
      const closed = new Promise<void>((resolve) => response.once('close', resolve))
      response.resume()
      assert.equal(connection.peer?.signal.aborted, false)
      assert.equal(connection.providerMounted, true)
      await withdraw()
      await closed
      assert.equal(await request(port, host), 503)
      assert.equal(await request(port, host, stream, cookie), 503)
      assert.equal(connection.peer?.signal.aborted, true)
      assert.equal(connection.providerMounted, false)
      connection.provideRegistry()
      await f.ctx.fiber.await()
      assert.equal(await request(port, host), 200)
      assert.equal(connection.providerMounted, true)
      assert.equal(connection.legacyCalls, 0)
    } finally {
      await f.close()
    }
  })
}

for (const [missing, diagnostic] of [
  ['provider', /Connection lacks the authentication provider registry/u],
  ['createPeer', /Connection lacks createPeer/u],
  ['remote', /incompatible Remote hook poll/u],
  ['mixed', /Connection 1\.0\.0 and WebServer 0\.3\.0-rc\.1/u],
] as const) {
  test(`synthetic provider fails closed without ${missing}`, async () => {
    const f = await syntheticHost(
      '0.3.0-rc.1',
      missing === 'mixed' ? { connectionVersion: '1.0.0' } : {},
    )
    try {
      const fiber = f.start()
      await fiber.await()
      const port = f.ctx.webServer.port
      const host = 'future.example'
      assert.equal(await request(port, host, '/api/private'), 503)
      const connection = provideSyntheticConnection(
        f.ctx,
        missing === 'mixed' ? undefined : missing,
      )
      connection.provideRegistry()
      await f.ctx.fiber.await()
      await assert.rejects(request(port, host, '/api/private'))
      assert.match(f.ctx.logger.buffer.flatMap(({ args }) => args).join('\n'), diagnostic)
      assert.equal(connection.legacyCalls, 0)
      assert.equal(connection.providerMounted, false)
      assert.equal(Object.hasOwn(connection.remote.tickets, 'consume'), false)
    } finally {
      await f.close()
    }
  })
}

test('synthetic provider WebServer without readResource is rejected before listening', async () => {
  const f = await syntheticHost('0.3.0-rc.1', { resource: false })
  try {
    await assert.rejects(f.start().await(), /WebServer lacks the resource admission contract/u)
    assert.equal(f.ctx.get('webServer'), undefined)
  } finally {
    await f.close()
  }
})

test('omitted entry derives an admitted root from the actual ephemeral IPv4 port', async () => {
  const f = await fixture({ host: '127.0.0.2', port: 0, preserveOriginPaths: ['/api'] }, {})
  try {
    assert.ok(f.server.port > 0)
    assert.equal(f.server.publicUrl, `http://127.0.0.2:${f.server.port}/`)
    assert.deepEqual(f.server.connectionTrustedHosts, [`127.0.0.2:${f.server.port}`])
    const response = await fetch(f.server.publicUrl + 'auth-remote/ready')
    assert.equal(response.status, 200)
    assert.equal((await response.json()).ready, true)
  } finally {
    await f.cleanup()
  }
})

test('legacy single/empty input migrates once in memory and explicit coexistence fails', async () => {
  for (const allowedOrigins of [[], ['https://legacy.example/']]) {
    const input = { allowedOrigins }
    const snapshot = JSON.stringify(input)
    const f = await fixture(input)
    try {
      assert.equal(JSON.stringify(input), snapshot)
      assert.equal(
        f.server.publicUrl,
        allowedOrigins.length ? 'https://legacy.example/' : `http://127.0.0.1:${f.server.port}/`,
      )
    } finally {
      await f.cleanup()
    }
  }
  for (const allowedOrigins of [[], ['https://same.example']])
    await assert.rejects(
      fixture({ publicUrl: 'https://same.example', allowedOrigins }),
      /publicUrl.*allowedOrigins/u,
    )
  await assert.rejects(
    fixture({ allowedOrigins: ['https://a.example', 'https://a.example'] }),
    /one.*unique/u,
  )
})

for (const invalidPort of [undefined, 0])
  test(`missing or invalid native port (${String(invalidPort)}) releases listener, admin socket and storage lock`, async () => {
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-finalize-fail-'))
    const ctx = new Context()
    const port = 13133
    ctx.provide('profileContext', { dir: profile, name: 'web' } as never)
    ctx.provide('webStartup', { host: '127.0.0.1', port } as never)
    class InvalidNativePort extends AuthRemoteWebServer {
      override get port() {
        return invalidPort
      }
    }
    try {
      const fiber = ctx.plugin(InvalidNativePort, {})
      await assert.rejects(fiber.await(), /listener|port|publicUrl/u)
      await assert.rejects(request(port, `127.0.0.1:${port}`))
      await assert.rejects(access(join(profile, 'auth-remote', 'admin.sock')))
      const { AuthStateStore } = await import('../../src/storage/store.js')
      const reopened = await AuthStateStore.open(profile)
      await reopened.close()
    } finally {
      await ctx.fiber.dispose()
      await rm(profile, { recursive: true, force: true })
    }
  })
