import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import semver from 'semver'
import { classifyDshSupport, warnDshSupport } from '../../src/shared/dsh-support.js'
import { testedDshVersions } from '../../scripts/runtime.mjs'
import {
  assertConnectionCompatibility,
  assertWebServerCompatibility,
  connectionProtocol,
  hasDeviceHubBundle,
  SUPPORTED_DSH_RANGE,
} from '../../src/adapters/dsh/compatibility.js'

const require = createRequire(import.meta.url)

test('fresh device registration requires the WebApp-declared same-version Hub package', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'auth-remote-hub-identity-'))
  const anchor = join(directory, 'package.json')
  const version = '0.3.0-rc.4'
  const web = '@deepseek-ai/dsh-web-app'
  const hub = '@deepseek-ai/dsh-device-hub'
  async function manifest(name: string, release: string, dependencies?: Record<string, string>) {
    const path = join(directory, 'node_modules', name)
    await mkdir(path, { recursive: true })
    await writeFile(
      join(path, 'package.json'),
      JSON.stringify({ name, version: release, dependencies }),
    )
  }
  try {
    await manifest(hub, version)
    await manifest(web, version)
    assert.equal(hasDeviceHubBundle(anchor, version), false)
    await manifest(web, version, { [hub]: '0.3.0-rc.1' })
    assert.equal(hasDeviceHubBundle(anchor, version), false)
    await manifest(web, version, { [hub]: version })
    await manifest(hub, '0.3.0-rc.1')
    assert.equal(hasDeviceHubBundle(anchor, version), false)
    await manifest(hub, version)
    assert.equal(hasDeviceHubBundle(anchor, version), true)
    assert.equal(hasDeviceHubBundle(anchor, '0.2.2-rc.5'), false)
    assert.equal(hasDeviceHubBundle(undefined, version), false)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('declared compatible DSH releases match the exact runtime targets', () => {
  const manifest = require('../../package.json')
  assert.deepEqual(
    manifest.dsh.compatibility.dshReleases,
    Object.fromEntries(testedDshVersions.map((version) => [version, 'compatible'])),
  )
})

test('DSH loader peer range and runtime gate admit upgrades, including prereleases', () => {
  const manifest = require('../../package.json')
  const peers = Object.entries(manifest.peerDependencies).filter(([name]) =>
    name.startsWith('@deepseek-ai/dsh-'),
  )
  assert.ok(peers.length > 0)
  assert.equal(manifest.engines.dsh, SUPPORTED_DSH_RANGE)
  assert.equal(manifest.engines.node, '>=24')
  const loaderSemver = { includePrerelease: true }
  for (const [, range] of peers) {
    assert(typeof range === 'string')
    assert(semver.subset(range, SUPPORTED_DSH_RANGE, loaderSemver))
    assert(semver.subset(SUPPORTED_DSH_RANGE, range, loaderSemver))
    for (const version of [
      '0.3.0-alpha.1',
      '0.3.0-rc.1',
      '0.3.0-rc.2',
      '0.3.0-rc.3',
      '0.3.0-rc.4',
      '0.3.0-rc.5',
      '0.4.0-alpha.1',
      '0.4.0-alpha.2',
      '0.4.0-alpha.3',
      '0.4.0-rc.1',
      '0.4.0-rc.2',
      '0.4.1-alpha.1',
    ]) {
      assert.equal(semver.satisfies(version, range), true, version)
    }
  }
  // DSH preflight explicitly includes prereleases. These future examples test
  // version admission only, not the compatibility of unreleased host APIs.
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
    '0.2.2-rc.2',
    '0.2.2-rc.3',
    '0.2.2-rc.4',
    '0.2.2-rc.5',
    '0.2.3-alpha.2',
    '0.3.0-rc.1',
    '1.0.0',
  ]) {
    assert.equal(semver.satisfies(version, SUPPORTED_DSH_RANGE, { includePrerelease: true }), true)
  }
  for (const version of [
    '0.1.7-rc.1',
    '0.1.7-rc.2',
    '0.2.0-rc.1',
    '0.2.0-rc.2',
    '0.2.1-alpha.1',
    '0.2.1-alpha.2',
    '0.1.6',
    '0.1.7-alpha.1',
    'invalid',
  ]) {
    assert.equal(semver.satisfies(version, SUPPORTED_DSH_RANGE, { includePrerelease: true }), false)
  }
})

test('forward version admission still rejects missing native authentication capabilities', () => {
  const assertConnection = (input: unknown) =>
    assertConnectionCompatibility(input as HostConnectionHandle)
  assert.throws(() => assertConnection({}), /lacks the authentication provider registry/u)
  assert.throws(
    () => assertConnection({ authentication: { register() {} } }),
    /lacks the authentication provider registry/u,
  )
  assert.throws(
    () => assertConnection({ authentication: { register() {}, authenticate() {} } }),
    /lacks createPeer/u,
  )
})

test('retirement classification is independent of the protocol and the actual SDK identity', () => {
  const messages: string[] = []
  const status = classifyDshSupport('0.2.2-alpha.2', new Set(testedDshVersions))
  assert.equal(status.state, 'retired')
  warnDshSupport(status, (message) => messages.push(message))
  assert.equal(messages.length, 1)
  for (const version of ['0.2.1-alpha.3', '0.2.1-alpha.4', '0.2.1-alpha.5', status.version]) {
    assert.equal(classifyDshSupport(version, new Set(testedDshVersions)).state, 'retired')
    assert.equal(connectionProtocol(version), 'provider')
  }
  const available = {
    authentication: { register() {}, authenticate() {} },
    createPeer() {},
  } as unknown as HostConnectionHandle
  assert.equal(assertConnectionCompatibility(available), '0.4.1-alpha.1')
  assert.throws(
    () => assertConnectionCompatibility(available, undefined, '0.2.2-rc.4'),
    /Connection 0\.4\.1-alpha\.1 and WebServer 0\.2\.2-rc\.4/u,
  )
})

test('forward version admission still rejects duplicate host package copies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'auth-remote-compatibility-'))
  const ctx = new Context()
  const anchor = join(directory, 'package.json')
  try {
    for (const name of ['dsh-host-webserver', 'dsh-client-connection']) {
      const packageName = `@deepseek-ai/${name}`
      const path = join(directory, 'node_modules', packageName)
      await mkdir(path, { recursive: true })
      await writeFile(
        join(path, 'package.json'),
        JSON.stringify(require(`${packageName}/package.json`)),
      )
    }
    ctx.provide('profileContext', { installAnchor: anchor } as never)
    assert.throws(() => assertWebServerCompatibility(ctx), /duplicate WebServer package copies/u)
    assert.throws(
      () => assertConnectionCompatibility({} as HostConnectionHandle, anchor),
      /duplicate Connection package copies/u,
    )
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
