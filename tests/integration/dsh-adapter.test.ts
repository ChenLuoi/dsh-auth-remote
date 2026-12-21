import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { startupLines } from '../../src/adapters/dsh/startup-urls.js'
import { GuardedWebServer, READY_PATH, type WebGate } from '../../src/adapters/dsh/webserver.js'
import { resolveStartupConfig, finalizeAuthConfig, type AuthConfig } from '../../src/config.js'
import { AuthRemoteWebServer } from '../../src/index.js'
import { runTokenSdkSuite } from '../helpers/token-sdk.js'

const origin = 'http://auth-remote.test:13090'
const listener = { host: '127.0.0.1', port: 0 }
const require = createRequire(import.meta.url)
// Carrier-only tests use a fixed public authority over an ephemeral backend.
// Final source rules still come exclusively from the production parser.
function carrierConfig(
  input: AuthConfig,
  listener: {
    host: string
    port: number
    compression?: 'none' | 'gzip'
    compressionLevel?: number
    compressionThresholdBytes?: number
  },
) {
  const pending = resolveStartupConfig(input, listener, {
    version: require('@deepseek-ai/dsh-host-webserver/package.json').version,
    profileDir: '/tmp/auth-remote-adapter',
    cwd: process.cwd(),
  })
  const config = finalizeAuthConfig(pending, {
    host: listener.host,
    port: listener.port || 13090,
    protocol: 'http:',
  })
  return {
    ...config,
    port: listener.port,
    compression: listener.compression ?? 'none',
    compressionLevel: listener.compressionLevel ?? 1,
    compressionThresholdBytes: listener.compressionThresholdBytes ?? 1024,
  }
}
const config = carrierConfig({ publicUrl: origin }, listener)

test('real Token SDK authority, WebServer and readiness boundaries', async (context) => {
  context.diagnostic(await runTokenSdkSuite('token-contracts.test.ts'))
})

test('direct WebServer callers must supply an admitted version', async () => {
  const ctx = new Context()
  try {
    for (const version of [undefined, 'invalid', '0.2.1-alpha.2']) {
      assert.throws(
        () => new GuardedWebServer(ctx, { ...config, version: version! }),
        /no Connection protocol/u,
      )
    }
    assert.equal(ctx.get('webServer'), undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('startup output shows the listener and one distinct public root, deduplicating equal entries', () => {
  const remote = carrierConfig(
    { allowedOrigins: ['https://dsh.example.com:442'] },
    { host: '192.0.2.10', port: 13090 },
  )
  assert.deepEqual(startupLines('web', remote), [
    'dsh web start at',
    '  http://192.0.2.10:13090',
    '',
    'public access at',
    '  https://dsh.example.com:442',
  ])
  const loopback = carrierConfig(
    { allowedOrigins: ['http://127.0.0.1:13090'] },
    { host: '127.0.0.1', port: 13090 },
  )
  assert.deepEqual(startupLines('private', loopback), [
    'dsh private start at',
    '  http://127.0.0.1:13090',
  ])
  assert.deepEqual(startupLines('web', carrierConfig({}, listener)), [
    'dsh web start at',
    '  http://127.0.0.1:13090',
  ])
})

test('configuration refuses unsafe origins, path prefixes and session lifetimes before listening', () => {
  const base = { allowedOrigins: [origin] }
  assert.equal(carrierConfig(base, { host: '127.0.0.1', port: 13091 }).port, 13091)
  assert.equal(carrierConfig(base, listener).compression, 'none')
  assert.equal(carrierConfig(base, { host: '127.0.0.2', port: 0 }).host, '127.0.0.2')
  for (const host of ['localhost', '192.0.2.999', '', '0.0.0.0']) {
    assert.throws(() => carrierConfig(base, { host, port: 0 }), /host/u)
  }
  assert.throws(
    () => carrierConfig({ ...base, unexpected: true } as never, listener),
    /unknown config key/u,
  )
  for (const entry of [
    'https://user:pass@example.com',
    'https://example.com/path',
    'https://example.com?x=1',
    'https://example.com/#hash',
    'file:///tmp',
  ]) {
    assert.throws(() => carrierConfig({ ...base, allowedOrigins: [entry] }, listener), /publicUrl/u)
  }
  assert.deepEqual(carrierConfig({}, listener).allowedOrigins, ['http://127.0.0.1:13090'])
  assert.deepEqual(
    carrierConfig({ ...base, allowedOrigins: ['HTTPS://EXAMPLE.COM:443'] }, listener)
      .allowedOrigins,
    ['https://example.com'],
  )
  for (const path of [
    '/api/',
    '/api?x',
    '/api#x',
    '/api/*',
    '/api/%2F',
    '/api/%5c',
    '/api/../other',
    '//evil',
  ]) {
    assert.throws(
      () => carrierConfig({ ...base, preserveOriginPaths: [path] }, listener),
      /preserveOriginPaths/u,
    )
  }
  assert.throws(
    () => carrierConfig({ ...base, preserveOriginPaths: ['/api', '/api'] }, listener),
    /duplicate/u,
  )
  assert.throws(
    () => carrierConfig({ ...base, sessionHours: 0 }, listener),
    /sessionHours|positive|number/u,
  )
  assert.throws(
    () => carrierConfig({ ...base, sessionHours: Number.MAX_SAFE_INTEGER }, listener),
    /sessionHours/u,
  )
  assert.deepEqual(
    carrierConfig({ ...base, preserveOriginPaths: ['/api', '/plugins/%E4%B8%AD'] }, listener)
      .preserveOriginPaths,
    ['/api', '/plugins/%E4%B8%AD'],
  )
})

test('formal entry refuses to bind without a profile storage location', async () => {
  const ctx = new Context()
  ctx.provide('webStartup', { host: '127.0.0.1', port: 13093 } as never)
  try {
    const fiber = ctx.plugin(AuthRemoteWebServer, {
      allowedOrigins: [origin],
    })
    await assert.rejects(fiber.await(), /profileContext is required/u)
    await assert.rejects(fetch('http://127.0.0.1:13093/auth-remote/ready'))
  } finally {
    await ctx.fiber.dispose()
  }
})

async function request(
  port: number,
  path: string,
  host = new URL(origin).host,
  headers: Record<string, string> = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port, path, headers: { host, ...headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
        })
        res.on('end', () => {
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode,
              headers: res.headers as HeadersInit,
            }),
          )
        })
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end()
  })
}

test('native resource reads retain peer, match order, handler shadowing, HEAD and disposal without HTTP gate', async () => {
  const ctx = new Context()
  class TestServer extends GuardedWebServer {
    constructor(context: Context) {
      super(context, config)
    }
  }
  try {
    await ctx.plugin(TestServer, config)
    await ctx.fiber.await()
    const server = ctx.webServer
    const peer = { principal: { kind: 'viewer', shareId: 'native-read' } }
    let lastPeer: unknown
    let canceled = 0
    const resource = (label: string) => async (_request: Request, current: unknown) => {
      lastPeer = current
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(label))
          },
          cancel() {
            canceled++
          },
        }),
        { headers: { 'x-route': label } },
      )
    }
    const fallback = server.registerFallback({ resource: resource('fallback') })
    const prefix = server.register({ kind: 'prefix', path: '/r', resource: resource('prefix') })
    const longest = server.register({
      kind: 'prefix',
      path: '/r/deep',
      resource: resource('longest'),
    })
    const exact = server.register({
      kind: 'exact',
      path: '/r/deep/exact',
      resource: resource('exact'),
    })
    const read = (path: string, method = 'GET') =>
      server.readResource(new Request('http://x' + path, { method }), peer as never)
    for (const [path, expected] of [
      ['/other', 'fallback'],
      ['/r', 'prefix'],
      ['/r/deep/x', 'longest'],
      ['/r/deep/exact', 'exact'],
    ]) {
      const response = await read(path!)
      assert.equal(response.headers.get('x-route'), expected)
      assert.equal(lastPeer, peer)
      await response.body!.cancel()
    }
    exact()
    assert.equal((await read('/r/deep/exact', 'HEAD')).headers.get('x-route'), 'longest')
    const head = await read('/r', 'HEAD')
    assert.equal(await head.text(), '')
    assert.equal(canceled, 6)
    const shadow = server.register({
      kind: 'exact',
      path: '/r/deep/exact',
      handler() {
        assert.fail('readResource called handler')
      },
    })
    assert.equal((await read('/r/deep/exact')).status, 404)
    const unsupported = await read('/r', 'POST')
    assert.equal(unsupported.status, 405)
    assert.equal(unsupported.headers.get('allow'), 'GET, HEAD')
    shadow()
    longest()
    prefix()
    fallback()
    assert.equal((await read('/r')).status, 404)
    const handlerFallback = server.registerFallback(() =>
      assert.fail('readResource called fallback handler'),
    )
    assert.equal((await read('/other')).status, 404)
    handlerFallback()
    server.register({
      kind: 'exact',
      path: '/throws',
      resource: async () => {
        throw new Error('native resource error')
      },
    })
    await assert.rejects(read('/throws'), /native resource error/u)
    assert.equal((await request(server.port, '/throws')).status, 503)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('resource admission fails for missing or un-installable private native boundaries before listening', async () => {
  const install = Reflect.get(GuardedWebServer.prototype, 'installResourceBoundary')
  for (const shape of ['missing', 'invalid', 'locked', 'handler-only'] as const) {
    const ctx = new Context()
    try {
      const native = new WebServer(ctx, config)
      const serve = Reflect.get(native, 'serveResource')
      assert.equal(native.port, undefined)
      Object.defineProperty(native, 'serveResource', {
        value: shape === 'locked' ? serve : shape === 'invalid' ? null : undefined,
        configurable: shape !== 'locked',
      })
      if (shape === 'handler-only') {
        Object.defineProperty(native, 'readResource', { value: undefined })
        assert.equal(Reflect.apply(install, native, []), false)
      } else if (shape === 'locked') {
        assert.throws(() => Reflect.apply(install, native, []), TypeError)
      } else {
        assert.throws(
          () => Reflect.apply(install, native, []),
          /resource HTTP boundary serveResource/u,
        )
      }
      assert.equal(native.port, undefined)
    } finally {
      await ctx.fiber.dispose()
    }
  }
})
