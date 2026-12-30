import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { testedDshVersions, upgradeBaselineDsh } from '../../scripts/runtime.mjs'
import { sha256 } from '../../scripts/verify-packed.mjs'
import {
  assertUpgradeProfile,
  parseUpgradeOptions,
  upgradeReport,
  upgradeTargets,
  verifyUpgradeArchive,
} from '../upgrade/plugin-upgrade.js'

test('migration always starts at the published Alpha and takes exactly three target paths', () => {
  assert.equal(upgradeBaselineDsh, '0.4.0-alpha.1')
  assert(!testedDshVersions.includes(upgradeBaselineDsh))
  assert(upgradeTargets.every((version) => testedDshVersions.includes(version)))
  assert.deepEqual(upgradeTargets, ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1'])
  const digest = 'a'.repeat(64)
  const args = ['--from-archive', 'old.tgz', '--archive', 'new.tgz', '--sha256', digest]
  assert.deepEqual(parseUpgradeOptions(args), {
    fromArchive: resolve('old.tgz'),
    archive: resolve('new.tgz'),
    digest,
  })
  assert.throws(() => parseUpgradeOptions(args.slice(0, -2)), /once/u)
  assert.throws(() => parseUpgradeOptions([...args, '--archive', 'other.tgz']), /once/u)
  assert.throws(() => parseUpgradeOptions([...args.slice(0, -1), 'invalid']), /SHA-256/u)
  assert.throws(
    () =>
      parseUpgradeOptions([
        '--archive',
        'old.tgz',
        '--from-archive',
        './old.tgz',
        '--sha256',
        digest,
      ]),
    /paths must differ/u,
  )
})

test('upgrade inputs use the exact published identity and the candidate name, digest, version and declarations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-upgrade-input-'))
  try {
    const packageRoot = join(directory, 'package')
    await mkdir(packageRoot)
    const manifest = {
      name: 'dsh-auth-remote',
      version: '0.5.3',
      dsh: {
        compatibility: {
          dshReleases: Object.fromEntries(upgradeTargets.map((target) => [target, 'compatible'])),
        },
      },
    }
    const pack = async (contents: unknown) => {
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify(contents))
      const result = spawnSync('tar', ['-czf', '-', '-C', directory, 'package'])
      assert.equal(result.status, 0)
      return result.stdout
    }
    const correct = await pack(manifest)
    const name = 'dsh-auth-remote-0.5.3.tgz'
    assert(verifyUpgradeArchive(correct, name, sha256(correct), 'candidate').has('package.json'))
    assert.throws(
      () => verifyUpgradeArchive(correct, name, 'a'.repeat(64), 'candidate'),
      /digest differs/u,
    )
    assert.throws(
      () => verifyUpgradeArchive(correct, 'other.tgz', sha256(correct), 'candidate'),
      /filename/u,
    )
    assert.throws(
      () => verifyUpgradeArchive(correct, name, sha256(correct), 'published'),
      /filename/u,
    )
    assert.throws(
      () =>
        verifyUpgradeArchive(correct, 'dsh-auth-remote-0.5.2.tgz', sha256(correct), 'published'),
      /published archive digest differs/u,
    )
    const wrongName = await pack({ ...manifest, name: 'other' })
    assert.throws(
      () => verifyUpgradeArchive(wrongName, name, sha256(wrongName), 'candidate'),
      /package name/u,
    )
    const wrongVersion = await pack({ ...manifest, version: '0.5.2' })
    assert.throws(
      () => verifyUpgradeArchive(wrongVersion, name, sha256(wrongVersion), 'candidate'),
      /version/u,
    )
    const incomplete = await pack({
      ...manifest,
      dsh: { compatibility: { dshReleases: { '0.4.0-rc.1': 'compatible' } } },
    })
    assert.throws(
      () => verifyUpgradeArchive(incomplete, name, sha256(incomplete), 'candidate'),
      /does not declare 0\.4\.0-rc\.2/u,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('upgrade validation rejects profile paths that escape or share access outside the new home', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dsh-upgrade-isolation-'))
  try {
    const home = join(parent, 'home')
    const profile = join(home, 'profiles/web')
    const other = join(parent, 'outside')
    await mkdir(home, { mode: 0o700 })
    await mkdir(profile, { recursive: true })
    await mkdir(other)
    await assertUpgradeProfile(home, profile)
    await assert.rejects(assertUpgradeProfile(home, other), /isolated web profile/u)
    await chmod(home, 0o755)
    await assert.rejects(assertUpgradeProfile(home, profile), /must be private/u)
    await chmod(home, 0o700)
    await rm(profile, { recursive: true })
    await symlink(other, profile)
    await assert.rejects(assertUpgradeProfile(home, profile), /real local directory/u)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})

test('partial upgrade reports fail and expose only the explicit release evidence fields', () => {
  const secret = 'private-fixture-value'
  const digest = 'a'.repeat(64)
  const producer = 'b'.repeat(64)
  const runtimes = upgradeTargets.map((version) => ({
    version,
    bin: `/private/${secret}`,
    lockSha256: 'c'.repeat(64),
    device: secret,
  }))
  const from = { ...runtimes[0]!, version: '0.4.0-alpha.1' as const }
  const paths = runtimes.map(
    (to) =>
      ({
        to,
        durationMs: 12,
        phase: 'candidate password, replay protection and backup codes',
        outcome: 'passed',
        installed: { fromVersion: '0.5.2', toVersion: '0.5.3' },
        cookie: secret,
        path: `/private/${secret}`,
        backupCodes: [secret],
      }) as const,
  )
  const partial = upgradeReport(digest, producer, from, paths.slice(0, 1))
  assert.equal(partial.status, 'failed')
  const bootstrapFailure = upgradeReport(digest, producer, undefined, [
    {
      to: { version: '0.4.0-rc.1' },
      durationMs: 1,
      outcome: 'failed',
      phase: 'published runtime preparation',
    },
  ])
  assert.equal(bootstrapFailure.status, 'failed')
  assert.equal(bootstrapFailure.from.runtimeLockSha256, null)
  assert.equal(bootstrapFailure.paths[0]?.runtimeLockSha256, null)
  assert.equal(bootstrapFailure.paths[0]?.phase, 'published runtime preparation')
  assert.throws(() => upgradeReport(digest, producer, from, paths.slice(1)))
  assert.equal(
    upgradeReport(digest, producer, from, [{ ...paths[0]!, outcome: 'failed' }]).status,
    'failed',
  )
  const report = upgradeReport(digest, producer, from, paths)
  assert.equal(report.status, 'passed')
  assert.deepEqual(
    report.paths.map(({ toDsh }) => toDsh),
    [...upgradeTargets],
  )
  assert.equal(report.to.producerSha256, producer)
  assert.doesNotMatch(
    JSON.stringify(report),
    /private-fixture-value|\/private\/|cookie|device|backupCodes/u,
  )
})
