import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  assertRuntimeTarget,
  dshVersion,
  prepareDshRuntime,
  previousDshVersion,
  privateAccountTestVersions,
  providerTestVersions,
  testedDshVersions,
} from '../../scripts/runtime.mjs'
import {
  INSTALL_COMPATIBLE_DSH_RELEASES,
  RECOMMENDED_DSH_RELEASE,
  RETIRED_DSH_RELEASES,
} from '../../src/shared/dsh-support.js'
import { assertInstalledCandidate } from '../helpers/installed-candidate.mjs'
import { defaultDshTestVersion, dshTestTarget } from '../../scripts/dsh-test-targets.mjs'

test('exact test targets retain separate account, Connection and workspace contracts', () => {
  assert.equal(defaultDshTestVersion, '0.4.1-alpha.1')
  assert.equal(defaultDshTestVersion, RECOMMENDED_DSH_RELEASE)
  assert.deepEqual(privateAccountTestVersions, [
    '0.2.2-rc.2',
    '0.2.2-rc.3',
    '0.2.2-rc.4',
    '0.2.2-rc.5',
  ])
  assert.deepEqual(providerTestVersions, [
    '0.3.0-rc.1',
    '0.3.0-rc.2',
    '0.3.0-rc.3',
    '0.3.0-rc.4',
    '0.3.0-rc.5',
    '0.4.0-rc.1',
    '0.4.0-rc.2',
    '0.4.1-alpha.1',
  ])
  assert.equal(previousDshVersion('0.3.0-rc.5'), '0.3.0-rc.4')
  assert.equal(previousDshVersion('0.4.0-rc.1'), '0.3.0-rc.5')
  assert.equal(previousDshVersion('0.4.0-rc.2'), '0.4.0-rc.1')
  assert.equal(previousDshVersion('0.4.1-alpha.1'), '0.4.0-rc.2')
  assert.equal(dshTestTarget('0.2.1-rc.5').liveshare, null)
  assert.equal(dshTestTarget('0.2.2-rc.1').account, 'split')
  assert.equal(dshTestTarget('0.3.0-rc.5').directory, 'factory')
  assert.equal(dshTestTarget('0.4.1-alpha.1').directory, 'factory-editor')
  assert.throws(() => dshTestTarget('0.4.0-alpha.2'), /Unknown DSH test target/u)
})

test('no runtime is prepared for installation-only, retired or unknown hosts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'runtime-exclusions-'))
  try {
    for (const version of [
      ...INSTALL_COMPATIBLE_DSH_RELEASES,
      ...RETIRED_DSH_RELEASES.map((record) => record.version),
      '0.2.3-alpha.1',
      '8.0.0-rc.1',
    ])
      await assert.rejects(
        prepareDshRuntime(join(root, version), 'excluded-runtime', version),
        /Unknown runtime target/u,
      )
    assert.deepEqual(await readdir(root), [])
    assert.throws(
      () => assertRuntimeTarget('0.3.0-rc.4', 'previous-host', '0.3.0-rc.1'),
      /Wrong previous-host runtime identity/u,
    )
    assert.throws(
      () => assertRuntimeTarget(testedDshVersions[0], 'private-account', testedDshVersions[0]),
      /Unexpected private-account runtime/u,
    )
    assert.throws(
      () => assertRuntimeTarget(dshVersion, 'prepared', dshVersion),
      /Unknown runtime role/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test(
  'runtime preparation cancellation kills an uncooperative detached process group',
  { timeout: 20_000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'runtime-cancel-'))
    const previousPath = process.env.PATH
    const cancellation = new AbortController()
    let preparing: Promise<string> | undefined
    try {
      const bin = join(root, 'bin')
      const pidPath = join(root, 'pid')
      const installModePath = join(root, 'install-mode')
      await mkdir(bin)
      await writeFile(
        join(bin, 'pnpm'),
        `#!${process.execPath}
const { writeFileSync } = require('node:fs')
if (process.argv[2] === '--version') {
  writeFileSync('pnpm-lock.yaml', 'importers:\\n  .:\\n    packageManagerDependencies: {}\\n')
  console.log('12.5.1')
  process.exit(0)
}
process.on('SIGTERM', () => {})
writeFileSync(${JSON.stringify(installModePath)}, process.argv.slice(2).join(' '))
writeFileSync(${JSON.stringify(pidPath)}, String(process.pid))
setInterval(() => {}, 1000)
`,
        { mode: 0o755 },
      )
      process.env.PATH = bin + ':' + previousPath
      preparing = prepareDshRuntime(
        join(root, 'runtime'),
        'cancelled-preparation',
        '0.2.1-rc.5',
        cancellation.signal,
      )
      void preparing.catch(() => {})
      let pid = 0
      for (let attempt = 0; attempt < 100 && !pid; attempt++) {
        pid = Number(await readFile(pidPath, 'utf8').catch(() => '0'))
        if (!pid) await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert(pid > 0, 'preparation probe did not start')
      assert.equal(
        await readFile(installModePath, 'utf8'),
        'install --package-import-method=copy --no-frozen-lockfile',
      )
      cancellation.abort(new Error('intentional preparation cancellation'))
      await assert.rejects(preparing, /intentional preparation cancellation/u)
      assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' })
    } finally {
      cancellation.abort()
      await preparing?.catch(() => {})
      process.env.PATH = previousPath
      await rm(root, { recursive: true, force: true })
    }
  },
)

test('installed candidate checks reject altered bytes, extra files and shared hardlinks', async () => {
  const home = await mkdtemp(join(tmpdir(), 'private-installed-'))
  const directory = join(home, 'installed')
  try {
    await mkdir(directory)
    const files = new Map([['package.json', Buffer.from('candidate')]])
    await writeFile(join(directory, 'package.json'), 'candidate')
    await assertInstalledCandidate(directory, home, files)
    await writeFile(join(directory, 'package.json'), 'changed')
    await assert.rejects(assertInstalledCandidate(directory, home, files), /differs/u)
    await writeFile(join(directory, 'package.json'), 'candidate')
    await writeFile(join(directory, 'extra'), 'unexpected')
    await assert.rejects(assertInstalledCandidate(directory, home, files), /differs/u)
    await rm(join(directory, 'extra'))
    await link(join(directory, 'package.json'), join(home, 'shared'))
    await assert.rejects(
      assertInstalledCandidate(directory, home, files),
      /Shared package hardlink/u,
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
