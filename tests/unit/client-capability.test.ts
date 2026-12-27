import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { assertRemoteHostCapability, isAdministratorPage } from '../../src/client/adapters/dsh.js'
import { installDirectoryPicker } from '../../src/client/adapters/directory-picker.js'
import { installAuthenticatedHostCapability } from '../../src/adapters/dsh/browser-capability.js'
import {
  ACCOUNT_LOGIN_CAPABILITY,
  supportsManualAccountLogin,
} from '../../src/shared/account-login.js'
import { ManualAccountLogin } from '../../src/http/account-login.js'
import type { AuthService } from '../../src/auth/service.js'
import type { AuthStateStore } from '../../src/storage/store.js'
import type { GuardedWebServer } from '../../src/adapters/dsh/webserver.js'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { DELEGATION_CAPABILITY } from '../../src/shared/delegation.js'
import { DIRECTORY_PICKER_BACKEND } from '../../src/shared/directory-picker.js'

test('IPv6 and mapped loopback locations do not require a remote Host override', async () => {
  const ctx = new Context()
  ctx.provide('connection', { isLoopback: false } as never)
  try {
    for (const hostname of ['[::1]', '[::ffff:7f00:1]', 'localhost', '127.0.0.1']) {
      Object.defineProperty(globalThis, 'location', { configurable: true, value: { hostname } })
      assert.doesNotThrow(() => assertRemoteHostCapability(ctx), hostname)
    }
    for (const hostname of ['[::2]', '[::ffff:7f:1]', 'remote.example', '127.remote.example']) {
      Object.defineProperty(globalThis, 'location', { configurable: true, value: { hostname } })
      assert.throws(() => assertRemoteHostCapability(ctx), /Host settings capability/u)
    }
  } finally {
    Reflect.deleteProperty(globalThis, 'location')
    await ctx.fiber.dispose()
  }
})

test('manual adapter admits the SemVer floor including prereleases without an upper bound', async () => {
  for (const version of [
    undefined,
    'invalid',
    '0.2.1-alpha.2+build',
    '0.2.1-alpha.10',
    '0.3.0-alpha.1',
    '0.1.7-rc.1',
    '0.1.7-rc.2',
    '0.2.0-rc.1',
    '0.2.0-rc.2',
    '0.2.1-alpha.1',
    '0.2.1-alpha.2',
    '0.2.1-alpha.3',
    '0.2.1-alpha.4',
    '0.2.1-alpha.5',
    '0.2.1-rc.1',
    '0.2.1-rc.2',
    '0.2.1-rc.3',
    '0.2.1-rc.4',
    '0.2.1-rc.5',
    '0.2.2-alpha.2',
    '0.2.2-alpha.3',
    '0.2.2-rc.1',
    '0.2.1',
    '0.3.0',
  ]) {
    const enabled = !!version && supportsManualAccountLogin(version)
    const ctx = new Context()
    try {
      installAuthenticatedHostCapability(ctx, version)
      const table: IndexInjection[] = []
      ctx.emit('webserver/index-inject', table, { principal: { kind: 'owner' } } as never)
      assert.deepEqual(table[0], {
        kind: 'global',
        name: '__DSH_TRANSPORT__',
        value: { ownsHost: true },
      })
      assert.equal(
        table.some((entry) => entry.kind === 'global' && entry.name === ACCOUNT_LOGIN_CAPABILITY),
        enabled,
        String(version),
      )
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

test('an admitted manual server retains provider and bridge lifetimes when dynamically disabled', async () => {
  let dependencies = 0
  let bridges = 0
  let routes = 0
  let unsubscribed = false
  const adapter = new ManualAccountLogin(
    { inject: () => dependencies++ } as unknown as Context,
    {} as AuthService,
    {
      subscribe: () => () => {
        unsubscribed = true
      },
    } as unknown as AuthStateStore,
    '0.2.1-alpha.3',
    () => false,
  )
  adapter.install({
    installAccountCallbackBridge: () => bridges++,
    register: () => routes++,
  } as unknown as GuardedWebServer)
  assert.equal(dependencies, 1)
  assert.equal(bridges, 1)
  assert.equal(routes, 4)
  await adapter.dispose()
  assert.equal(unsubscribed, true)
})

test('manual admission uses SemVer ordering for prereleases and invalid input', () => {
  for (const version of [
    '0.2.1-alpha.3',
    '0.2.1-alpha.4',
    '0.2.1-alpha.5',
    '0.2.1-rc.1',
    '0.2.1-rc.2',
    '0.2.1-rc.3',
    '0.2.1-rc.4',
    '0.2.1-rc.5',
    '0.2.2-alpha.2',
    '0.2.2-alpha.3',
    '0.2.2-rc.1',
    '0.2.1-alpha.10',
    '0.2.1',
    '0.3.0-alpha.1',
  ])
    assert.equal(supportsManualAccountLogin(version), true)
  for (const version of ['', 'invalid', '0.2.1-alpha.2', '0.2.1-alpha.2+build', '0.2.0'])
    assert.equal(supportsManualAccountLogin(version), false)
})

test('only provider owner peers receive delegation and the old index accepts an absent peer', async () => {
  for (const [version, expectsPeer, ownerGlobals] of [
    ['0.2.2-rc.5', false, ['__DSH_TRANSPORT__', ACCOUNT_LOGIN_CAPABILITY]],
    ['0.3.0-rc.1', true, ['__DSH_TRANSPORT__', DELEGATION_CAPABILITY, ACCOUNT_LOGIN_CAPABILITY]],
    [undefined, false, ['__DSH_TRANSPORT__']],
    ['invalid', false, ['__DSH_TRANSPORT__']],
  ] as const) {
    const ctx = new Context()
    try {
      installAuthenticatedHostCapability(ctx, version)
      for (const [peer, expected] of [
        [undefined, expectsPeer ? [] : ownerGlobals],
        [{ principal: { kind: 'owner' } }, ownerGlobals],
        [{ principal: { kind: 'share-viewer' } }, []],
        [{ principal: { kind: 'future-guest' } }, []],
      ] as const) {
        const table: IndexInjection[] = []
        ctx.emit('webserver/index-inject', table, peer as never)
        assert.deepEqual(
          table.map((row) => row.kind === 'global' && row.name),
          expected,
        )
      }
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

test('only the Factory-era owner with a browse backend receives the directory advertisement', async () => {
  for (const [version, kind, principal, expected] of [
    ['0.2.2-rc.5', 'browse', 'owner', false],
    ['0.2.3-alpha.3', 'browse', 'owner', false],
    ['0.2.3-alpha.4', 'browse', 'owner', true],
    ['0.3.0-rc.4', 'browse', 'owner', true],
    ['0.3.0-rc.5', 'browse', 'owner', true],
    ['0.4.0-alpha.1', 'browse', 'owner', true],
    ['0.3.0-rc.4', 'native', 'owner', false],
    ['0.3.0-rc.4', 'browse', 'share-viewer', false],
    ['0.4.0-alpha.1', 'native', 'owner', false],
    ['0.4.0-alpha.1', 'browse', 'share-viewer', false],
  ] as const) {
    const ctx = new Context()
    try {
      ctx.provide('directoryPicker' as never, { capability: () => ({ kind }) } as never)
      installAuthenticatedHostCapability(ctx, version)
      const table: IndexInjection[] = []
      ctx.emit('webserver/index-inject', table, { principal: { kind: principal } } as never)
      const backend = table.find(
        (row) => row.kind === 'global' && row.name === DIRECTORY_PICKER_BACKEND,
      )
      assert.deepEqual(
        backend,
        expected
          ? { kind: 'global', name: DIRECTORY_PICKER_BACKEND, value: { kind: 'browse' } }
          : undefined,
      )
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

test('workspace flows register once per native slot declaration and recreate after removal', () => {
  const factory = 'directory.browser'
  const editor = 'workspace.dialogs.directoryFlow'
  const existing = [
    'conversation.hero.workspace.directoryFlow',
    'sidebar.workspaces.directoryFlow',
    'workspace.picker.directoryFlow',
  ]
  const registrations = new Set<string>()
  const injections = new Map<string, () => () => void>()
  const disposeExisting: (() => void)[] = []
  const slots = {
    registerFactory: ({ name, scope }: { name: string; scope: string }) => {
      assert.deepEqual({ name, scope }, { name: factory, scope: 'root' })
      assert(!registrations.has(name))
      registrations.add(name)
    },
    inject(name: string, register: () => () => void) {
      assert(!injections.has(name))
      injections.set(name, register)
      if (existing.includes(name)) disposeExisting.push(register())
    },
    register({ name }: { name: string }) {
      assert(!registrations.has(name))
      registrations.add(name)
      return () => assert(registrations.delete(name))
    },
  }
  const ctx = { get: () => slots } as unknown as Context
  try {
    installDirectoryPicker(ctx)
    Reflect.set(globalThis, DIRECTORY_PICKER_BACKEND, { kind: 'native' })
    installDirectoryPicker(ctx)
    assert.equal(injections.size, 0)
    assert.equal(registrations.size, 0)

    Reflect.set(globalThis, DIRECTORY_PICKER_BACKEND, { kind: 'browse' })
    installDirectoryPicker(ctx)
    assert.deepEqual([...injections.keys()], [...existing, editor])
    assert.deepEqual([...registrations], [factory, ...existing])
    const declareEditor = injections.get(editor)!
    for (let reload = 0; reload < 2; reload++) {
      const remove = declareEditor()
      assert.deepEqual([...registrations], [factory, ...existing, editor])
      remove()
      assert.deepEqual([...registrations], [factory, ...existing])
    }
  } finally {
    for (const dispose of disposeExisting) dispose()
    Reflect.deleteProperty(globalThis, DIRECTORY_PICKER_BACKEND)
  }
})

test('only absent or explicit native owner baseline admits administrator client effects', () => {
  try {
    assert.equal(isAdministratorPage(), true)
    for (const value of [
      undefined,
      null,
      true,
      [],
      {},
      { owner: true },
      { type: 'delta', owner: true },
      { type: 'baseline', owner: false, grants: [] },
      { type: 'baseline', owner: 'true' },
    ]) {
      Reflect.set(globalThis, '__DSH_REMOTE_ACCESS__', value)
      assert.equal(isAdministratorPage(), false, JSON.stringify(value))
    }
    Reflect.set(globalThis, '__DSH_REMOTE_ACCESS__', { type: 'baseline', owner: true })
    assert.equal(isAdministratorPage(), true)
  } finally {
    Reflect.deleteProperty(globalThis, '__DSH_REMOTE_ACCESS__')
  }
})
