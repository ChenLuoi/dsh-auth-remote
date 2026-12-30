import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context, symbols } from '@deepseek-ai/cordis'
import { RemoteDelegation } from '../../src/adapters/dsh/remote-delegation.js'
import type { GuardedWebServer } from '../../src/adapters/dsh/webserver.js'
import { AuthService } from '../../src/auth/service.js'
import { sessionHash } from '../../src/auth/sessions.js'
import { TOTP_PERIOD_MS, totpCode } from '../../src/auth/totp.js'
import type { AuthConnections, SessionPeer } from '../../src/http/connections.js'
import { createOriginPolicy, evaluateRequestOrigin } from '../../src/http/origin-policy.js'
import { setRequestContext } from '../../src/http/request-context.js'
import { pairingStyleSource } from '../../src/http/routes.js'
import { AuthStateStore, type CommitStage } from '../../src/storage/store.js'

const password = 'isolated delegation test password'

test('login CSP pins one native pairing stylesheet and grants none to Token hosts', () => {
  assert.equal(pairingStyleSource(), '')
  for (const version of [
    '0.3.0-rc.5',
    '0.4.0-alpha.1',
    '0.4.0-alpha.2',
    '0.4.0-alpha.3',
    '0.4.0-rc.1',
    '0.4.0-rc.2',
  ]) {
    assert.equal(
      pairingStyleSource(version),
      " 'sha256-PrUzr64MYTcghmDC6k0aA63yTxNcq3hn5d+e5yR1PKo='",
      version,
    )
  }
  assert.equal(
    pairingStyleSource('0.4.1-alpha.1'),
    " 'sha256-ZB3I+E8b0ugYfjz+c/Q3xiMW/nV+GLjS4rNyL69L7ik='",
  )
})

async function profile(now = 30_000) {
  const dir = await mkdtemp(join(tmpdir(), 'auth-remote-delegation-'))
  let inject: CommitStage | undefined
  let beforeRename: (() => void) | undefined
  const store = await AuthStateStore.open(dir, {
    onStage(stage) {
      if (stage === inject) throw new Error('simulated write error')
      if (stage === 'beforeRename') beforeRename?.()
    },
  })
  const auth = new AuthService(store, { sessionHours: 12, requireTotp: true }, { now: () => now })
  await auth.initialize('owner', password)
  const binding = await auth.login('owner', password)
  assert(binding.kind === 'binding')
  const { backupCodes } = await auth.confirmBinding(
    binding.challenge,
    totpCode(binding.secret, Math.floor(now / TOTP_PERIOD_MS)),
  )
  const attempt = await auth.login('owner', password)
  assert(attempt.kind === 'mfa')
  const signed = await auth.verifyMfa(attempt.challenge, backupCodes[0]!)
  return {
    auth,
    store,
    owner: sessionHash(signed.token),
    ownerToken: signed.token,
    code: backupCodes[1]!,
    secret: binding.secret,
    now: () => now,
    beforeRename(callback: () => void) {
      beforeRename = callback
    },
    get usedCodeCount() {
      return 10 - store.current().account!.totp!.backupCodeHashes.length
    },
    advance(delta: number) {
      now += delta
    },
    failAt(stage: CommitStage | undefined) {
      inject = stage
    },
    async close() {
      auth.dispose()
      await store.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

for (const [mode, name] of [
  ['sync', 'pairing preserves synchronous returns and reuses the durable session on retry'],
  ['async', 'pairing preserves async device arguments and reuses the durable session on retry'],
  ['cancel', 'pairing cancellation during async issuance prevents a delegated session'],
] as const) {
  test(name, { timeout: 10_000 }, async () => {
    const asynchronous = mode !== 'sync'
    const f = await profile(Date.now())
    const id = randomUUID()
    const device = { kind: 'browser' }
    const issued = 'dsh-remote-fixture=local'
    const peer = {} as SessionPeer
    const issuerStarted = Promise.withResolvers<void>()
    const releaseIssuer = Promise.withResolvers<void>()
    let issuerCalls = 0
    const record = { expiresAt: Date.now() + 30_000, outcome: { status: 'pending', cookie: '' } }
    const pairing = Object.create({
      poll(
        requestId: string,
        secret: string,
        authority: string,
        cancel: boolean,
        issue: (...args: unknown[]) => unknown,
      ) {
        assert.equal(requestId, id)
        assert.equal(secret, 'fixture-secret')
        assert.equal(authority, origin)
        if (cancel && record.outcome.status !== 'completed')
          record.outcome = { status: 'cancelled', cookie: '' }
        if (record.outcome.status !== 'approved')
          return asynchronous ? Promise.resolve(record.outcome) : record.outcome
        const settle = (cookie: unknown) => {
          if (record.outcome.status !== 'approved') return record.outcome
          if (typeof cookie !== 'string') return { status: 'unavailable' }
          record.outcome = { status: 'completed', cookie }
          return record.outcome
        }
        return asynchronous ? Promise.resolve(issue(device)).then(settle) : settle(issue())
      },
    })
    pairing.records = new Map([[id, record]])
    const native = Object.assign(
      Object.create({
        create() {},
        status(_id: string) {},
        cancel(_id: string) {},
        loginUrl() {},
        pairingRequests(_signal: AbortSignal) {},
        decidePairing(requestId: string, decision: string, _signal: AbortSignal) {
          assert.equal(requestId, id)
          assert.equal(decision, 'allow')
          record.outcome = { status: 'approved', cookie: '' }
          return 'approved'
        },
      }),
      {
        ctx: { invocation: { peer, signal: new AbortController().signal } },
        tickets: Object.create({ consume(_token: string) {}, state() {}, cancel() {} }),
        pairing,
      },
    )
    let authorize: (req: IncomingMessage, res: ServerResponse, actor: SessionPeer) => Promise<void>
    const gateway = {
      invoke: async () => native.decidePairing(id, 'allow', native.ctx.invocation.signal),
    }
    const events = new Context()
    const ctx = {
      get: (key: string) => (key === 'remoteConnection' ? { [symbols.original]: native } : gateway),
      on: events.on.bind(events),
    } as unknown as Context
    const server = {
      register: ({ handler }: { handler: typeof authorize }) => {
        authorize = handler
        return () => {}
      },
    } as unknown as GuardedWebServer
    const connections = { sessionHashForPeer: () => f.owner } as unknown as AuthConnections
    let origin: string
    events.on('webserver/request', async (req, res) => {
      const result = native.pairing.poll(
        id,
        'fixture-secret',
        origin,
        req.url === '/pairing/cancel',
        (...args: unknown[]) => {
          assert.deepEqual(args, asynchronous ? [device] : [])
          issuerCalls++
          if (!asynchronous) return issued
          issuerStarted.resolve()
          if (mode !== 'cancel') releaseIssuer.resolve()
          return releaseIssuer.promise.then(() => issued)
        },
      )
      assert.equal(result instanceof Promise, asynchronous)
      const value = await result
      res.writeHead(200, value.cookie ? { 'set-cookie': value.cookie } : undefined)
      res.end(JSON.stringify({ status: value.status }))
    })
    const initialAdapter = new RemoteDelegation(ctx, server, f.auth, f.store, connections)
    initialAdapter.dispose()
    const adapter = new RemoteDelegation(ctx, server, f.auth, f.store, connections)
    const listener = createServer((req, res) => {
      const handle = async () => {
        const context = evaluateRequestOrigin(createOriginPolicy([origin]), {
          rawHeaders: req.rawHeaders,
          method: req.method,
          target: req.url,
        })
        assert(context?.mayWriteCookie)
        setRequestContext(req, context)
        if (req.url === '/auth-remote/delegation') return authorize(req, res, peer)
        await events.waterfall(server, 'webserver/request', req, res, async () => {
          assert.fail('native pairing listener did not handle the request')
        })
      }
      void handle().catch((error: unknown) => {
        res.writeHead(500).end(error instanceof Error ? error.message : 'test request failed')
      })
    }).listen(0, '127.0.0.1')
    try {
      await once(listener, 'listening')
      const bound = listener.address()
      assert(bound && typeof bound !== 'string')
      origin = `http://127.0.0.1:${bound.port}`
      const post = (path: string, data = {}) =>
        fetch(origin + path, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(data),
        })
      const approval = { pairingId: id, requestId: randomUUID(), code: f.code, days: 3 }
      const receipts = await Promise.all([
        post('/auth-remote/delegation', approval),
        post('/auth-remote/delegation', approval),
      ])
      for (const receipt of receipts) {
        assert.equal(receipt.status, 200)
        assert.deepEqual(await receipt.json(), { result: 'approved' })
      }
      assert.equal(f.usedCodeCount, 2)
      if (mode === 'cancel') {
        const inFlight = post('/pairing/status')
        await Promise.race([
          issuerStarted.promise,
          inFlight.then(() => assert.fail('native issuance finished before cancellation')),
        ])
        const cancellation = await post('/pairing/cancel')
        releaseIssuer.resolve()
        for (const reply of [cancellation, await inFlight, await post('/pairing/status')]) {
          assert.equal(reply.status, 200)
          assert.deepEqual(await reply.json(), { status: 'cancelled' })
          assert.deepEqual(reply.headers.getSetCookie(), [])
        }
        assert.equal(issuerCalls, 1)
        assert.equal(f.auth.status().activeSessions, 1)
        return
      }
      f.failAt('beforeRename')
      const failed = await post('/pairing/status')
      assert.equal(failed.status, 503)
      assert.deepEqual(failed.headers.getSetCookie(), [])
      assert.equal(f.auth.status().activeSessions, 1)
      f.failAt(undefined)
      const replies = await Promise.all([post('/pairing/status'), post('/pairing/status')])
      const tokens: string[] = []
      for (const reply of replies) {
        assert.equal(reply.status, 200)
        assert.deepEqual(await reply.json(), { status: 'completed' })
        const cookies = reply.headers.getSetCookie()
        assert(cookies.length === 1 && cookies[0]!.startsWith('dsh_auth_remote='))
        tokens.push(cookies[0]!.slice('dsh_auth_remote='.length).split(';', 1)[0]!)
      }
      assert(tokens[0] === tokens[1])
      assert.equal(f.auth.session(tokens[0]!)?.source, 'delegated')
      assert.equal(f.auth.status().activeSessions, 2)
      assert.equal(issuerCalls, 1)
    } finally {
      releaseIssuer.resolve()
      adapter.dispose()
      await events.fiber.dispose()
      listener.closeAllConnections()
      await new Promise<void>((resolve) => listener.close(() => resolve()))
      await f.close()
    }
  })
}

test('step-up validates the latest account and consumes a backup code only for a successful commit', async () => {
  const f = await profile()
  try {
    assert.equal(f.usedCodeCount, 1)
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, undefined, async () => 'unexpected'),
      /invalid_factor/u,
    )
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, f.code, async () => {
        throw new Error('upstream action was withdrawn')
      }),
      /withdrawn/u,
    )
    assert.equal(f.usedCodeCount, 1)
    f.failAt('beforeRename')
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, f.code, async () => 'approved'),
      /simulated write error/u,
    )
    assert.equal(f.usedCodeCount, 1)
    f.failAt(undefined)
    assert.equal(await f.auth.authorizeRemote(f.owner, f.code, async () => 'approved'), 'approved')
    assert.equal(f.usedCodeCount, 2)
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, f.code, async () => 'duplicate'),
      /invalid_factor/u,
    )
  } finally {
    await f.close()
  }
})

test('remote authorization consumes a TOTP time step only once', async () => {
  const f = await profile()
  try {
    f.advance(TOTP_PERIOD_MS)
    const code = totpCode(f.secret, Math.floor(f.now() / TOTP_PERIOD_MS))
    assert.equal(await f.auth.authorizeRemote(f.owner, code, async () => 'approved'), 'approved')
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, code, async () =>
        assert.fail('replayed step reached Remote'),
      ),
      /invalid_factor/u,
    )
    assert.equal(f.usedCodeCount, 1)
  } finally {
    await f.close()
  }
})

test('expiry during authorization prevents publication and never consumes the verification again', async () => {
  const f = await profile()
  try {
    await assert.rejects(
      f.auth.authorizeRemote(f.owner, f.code, async () => {
        f.advance(12 * 3_600_000)
        return 'approved'
      }),
      /conflict/u,
    )
    assert.equal(f.usedCodeCount, 1)
    await assert.rejects(f.auth.claimRemote(f.owner, 2, 7), /unauthorized/u)
  } finally {
    await f.close()
  }
})

test('a policy update queued during native authorization is observed before factor commit', async () => {
  const f = await profile()
  try {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const request = f.auth.authorizeRemote(f.owner, f.code, async () => {
      entered.resolve()
      await release.promise
      return 'approved'
    })
    await entered.promise
    const update = f.auth.applyPolicy({ requireTotp: true, sessionHours: 1 })
    release.resolve()
    await assert.rejects(request, /conflict/u)
    await update
    assert.equal(f.usedCodeCount, 1)
    f.advance(TOTP_PERIOD_MS)
    assert.equal(await f.auth.authorizeRemote(f.owner, f.code, async () => 'approved'), 'approved')
  } finally {
    await f.close()
  }
})

test('the claim rechecks the owning A session and account epoch inside the state lock', async () => {
  const f = await profile()
  try {
    const owner = f.auth.passwordSession(f.owner)!
    await assert.rejects(f.auth.claimRemote(f.owner, owner.securityVersion - 1, 7), /unauthorized/u)
    const delegated = await f.auth.claimRemote(f.owner, owner.securityVersion, 7)
    assert.equal(f.auth.session(delegated.token)?.source, 'delegated')
    await assert.rejects(
      f.auth.authorizeRemote(sessionHash(delegated.token), f.code, async () => 'approved'),
      /unauthorized/u,
    )
    await f.auth.logout(f.ownerToken)
    await assert.rejects(f.auth.claimRemote(f.owner, owner.securityVersion, 7), /unauthorized/u)
    assert(f.auth.session(delegated.token))
    await f.auth.resetTotp()
    assert.equal(f.auth.session(delegated.token), null)
  } finally {
    await f.close()
  }
})

test('Token admission leaves a provider session and its absolute expiry in storage', async () => {
  const f = await profile()
  const token = new AuthService(f.store, f.auth.policySnapshot(), {
    now: f.now,
    allowDelegated: false,
  })
  try {
    const owner = f.auth.passwordSession(f.owner)!
    const delegated = await f.auth.claimRemote(f.owner, owner.securityVersion, 7)
    await token.enforceCurrentPolicy()
    assert.equal(token.session(delegated.token), null)
    assert.equal(token.session(f.ownerToken)?.source, 'password')
    await token.logout(delegated.token)
    assert.equal(f.auth.session(delegated.token)?.expiresAt, delegated.expiresAt)
  } finally {
    token.dispose()
    await f.close()
  }
})

test('queued or mid-write claims cannot commit after native expiry or unload', async () => {
  const f = await profile()
  try {
    const owner = f.auth.passwordSession(f.owner)!
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const barrier = f.store.transact(async () => {
      entered.resolve()
      await release.promise
    })
    await entered.promise
    const delayed = f.auth.claimRemote(f.owner, owner.securityVersion, 7, f.now() + 1)
    f.advance(1)
    release.resolve()
    await barrier
    await assert.rejects(delayed, /unauthorized/u)
    const lifetime = new AbortController()
    f.beforeRename(() => lifetime.abort())
    await assert.rejects(
      f.auth.claimRemote(f.owner, owner.securityVersion, 7, f.now() + 1000, lifetime.signal),
      /unauthorized/u,
    )
    assert.equal(f.auth.status().activeSessions, 1)
  } finally {
    await f.close()
  }
})
