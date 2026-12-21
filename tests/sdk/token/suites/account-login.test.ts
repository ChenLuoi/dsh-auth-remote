import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import DeepSeekAccount from '@deepseek-ai/dsh-deepseek-account'
import Authorization from '@deepseek-ai/dsh-authorization'
import { AuthRemoteWebServer } from '../../src/index.js'
import { AUTH_COOKIE } from '../../src/shared/auth-contract.js'
import { accountPlatform } from '../helpers/account-platform.js'
import { nativeHttp } from '../helpers/native-http.js'

test(
  'missing temporary Token callback fails before submission and preserves authentication',
  { timeout: 15_000 },
  async () => {
    const require = createRequire(import.meta.url)
    assert.equal(require('@deepseek-ai/dsh-deepseek-account/package.json').version, '0.2.2-rc.5')
    const profile = await mkdtemp(join(tmpdir(), 'auth-remote-token-account-'))
    const ctx = new Context()
    const platform = await accountPlatform()
    const publicUrl = 'https://token-account.test'
    const password = 'isolated token account password'
    const records = new Map<unknown, unknown>()
    ctx.provide('profileContext', { dir: profile, name: 'web' } as never)
    ctx.provide('webStartup', { host: '127.0.0.1', port: 0 } as never)
    ctx.provide('credentials', {
      readRecord: async (key: unknown) => records.get(key),
      describeRecord: async (key: unknown) => ({ configured: records.has(key) }),
      modifyRecord: async (key: unknown, update: (old: unknown) => Promise<unknown>) => {
        const value = await update(records.get(key))
        if (value !== undefined) records.set(key, value)
        return records.get(key)
      },
    } as never)
    try {
      await ctx.plugin(AuthRemoteWebServer, { publicUrl, requireTotp: false })
      const server = ctx.webServer as AuthRemoteWebServer
      await ctx.plugin(Connection, { trustedHosts: [...server.connectionTrustedHosts] })
      await ctx.plugin(Authorization)
      await ctx.plugin(DeepSeekAccount, {
        platformOrigin: platform.origin,
        harnessOrigin: platform.origin,
        inferenceOrigin: platform.origin,
        allowLoopbackHttp: true,
      })
      await ctx.fiber.await()
      await server.authentication.initialize('owner', password)
      const login = await server.authentication.login('owner', password)
      assert(login.kind === 'session')
      const call = (path: string, body?: unknown) =>
        nativeHttp(`http://127.0.0.1:${server.port}`, path, {
          origin: publicUrl,
          host: new URL(publicUrl).host,
          cookie: `${AUTH_COOKIE}=${login.token}`,
          ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        })
      const register = server.register.bind(server)
      let suppressed = false
      server.register = (route) => {
        if (route.kind !== 'exact' || route.path !== '/oauth/callback') return register(route)
        suppressed = true
        return () => {}
      }
      const started = await call('/auth-remote/account/start', {
        locale: 'en',
        timezoneOffsetSeconds: 0,
      })
      let view = started
      for (let i = 0; i < 100 && view.status === 200; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10))
        view = await call('/auth-remote/account/state')
      }
      assert.equal(suppressed, true)
      assert.equal(view.status, 503, view.body)
      assert.equal(JSON.parse(view.body).error, 'account_unavailable')
      assert.equal(platform.exchanges.length, 0)
      assert.equal((await call('/auth-remote/me')).status, 200)
    } finally {
      await ctx.fiber.dispose()
      await platform.close()
      await rm(profile, { recursive: true, force: true })
    }
  },
)
