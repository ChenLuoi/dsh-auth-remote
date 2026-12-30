import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { access, lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultDshTestVersion, dshTestTarget, dshTestTargets } from './dsh-test-targets.mjs'

export const project = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Input is an explicitly reviewed list of published versions and proven coverage relations. */
export function selectDshVerificationReleases(releases) {
  const selected = new Set()
  const alphas = new Set()
  const seen = new Set()
  for (const { version, retired = false, coveredAlphas = [] } of releases) {
    const release =
      /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|rc)\.(?:0|[1-9]\d*))?$/u.exec(
        version,
      )
    assert(release && !seen.has(version), `Invalid or duplicate DSH release: ${version}`)
    seen.add(version)
    const channel = release[1]
    if (channel === 'alpha') {
      assert.equal(coveredAlphas.length, 0, 'An Alpha cannot replace other Alpha targets')
      alphas.add(version)
    } else {
      for (const alpha of coveredAlphas) {
        assert(alphas.has(alpha), `No earlier published Alpha for coverage claim: ${alpha}`)
        selected.delete(alpha)
      }
    }
    if (!retired) selected.add(version)
  }
  return [...selected]
}

export const testedDshVersions = selectDshVerificationReleases(dshTestTargets)
export const providerTestVersions = testedDshVersions.filter(
  (version) => dshTestTarget(version).connection === 'provider',
)
export const privateAccountTestVersions = testedDshVersions.filter(
  (version) => dshTestTarget(version).account === 'private',
)
export const nativeAuthDisableRows = [
  '- id: webserver',
  '  disabled: true',
  '- id: authentication-token',
  '  disabled: true',
]
export const dshVersion = process.env.DSH_TEST_VERSION || defaultDshTestVersion
if (!testedDshVersions.includes(dshVersion)) {
  throw new Error(`DSH_TEST_VERSION must be one of: ${testedDshVersions.join(', ')}`)
}
export const testRuntime = join(project, '.cache/test-runtime', dshVersion)
export const testDsh = join(testRuntime, 'node_modules/.bin/dsh')
export const packageManifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
export const packageName = packageManifest.name
export const archive = join(project, 'artifacts', `${packageName}-${packageManifest.version}.tgz`)

export function previousDshVersion(version) {
  return testedDshVersions[testedDshVersions.indexOf(version) - 1]
}

export function assertRuntimeTarget(version, role, primary) {
  assert(testedDshVersions.includes(version), `Unknown runtime target: ${version}`)
  assert(testedDshVersions.includes(primary), `Unknown primary runtime target: ${primary}`)
  assert(
    ['primary', 'smoke', 'private-account', 'previous-host'].includes(role),
    `Unknown runtime role: ${role}`,
  )
  if (role === 'previous-host') {
    assert.equal(version, previousDshVersion(primary), 'Wrong previous-host runtime identity')
  } else {
    assert.equal(version, primary, `Wrong ${role} runtime identity`)
    if (role === 'private-account')
      assert(privateAccountTestVersions.includes(version), 'Unexpected private-account runtime')
  }
}

export function selectedTestDsh() {
  return process.env.DSH_TEST_BIN ? resolve(process.env.DSH_TEST_BIN) : testDsh
}

export function checkDshVersion(bin, version = dshVersion) {
  const result = spawnSync(bin, ['--version'], { encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0 || result.stdout.trim() !== version) {
    const actual = result.stdout.trim().split('\n', 1)[0] || `exit ${result.status}`
    throw new Error(`Expected DSH ${version} at ${bin}; received ${actual}`)
  }
}

export function checkPnpmVersion(cwd = project) {
  const expected = packageManifest.packageManager.split('@').at(-1)
  const result = spawnSync('pnpm', ['--version'], { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), expected, `Expected pnpm ${expected} in ${cwd}`)
  return expected
}

/** Detached verification children can outlive their leader; reap the whole group. */
export async function stopProcessGroup(child) {
  if (!child.pid) return
  const alive = () => {
    try {
      process.kill(-child.pid, 0)
      return true
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
      return false
    }
  }
  const kill = (signal) => {
    try {
      process.kill(-child.pid, signal)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  if (alive()) kill('SIGTERM')
  for (let attempt = 0; attempt < 50 && alive(); attempt++)
    await new Promise((resolve) => setTimeout(resolve, 100))
  if (alive()) kill('SIGKILL')
  for (let attempt = 0; attempt < 50 && alive(); attempt++)
    await new Promise((resolve) => setTimeout(resolve, 100))
  if (alive()) throw new Error(`Verification process group remains: ${child.pid}`)
}

export async function prepareDshRuntime(
  directory,
  name,
  version = dshVersion,
  signal,
  role = 'primary',
) {
  const primary =
    process.env.DSH_ACCEPTANCE_PRIMARY_DSH ?? (role === 'previous-host' ? dshVersion : version)
  assertRuntimeTarget(version, role, primary)
  return installRuntime(directory, name, version, signal, role)
}

// The last published migration host can leave the complete matrix. It is
// allowed only as the source of the standalone plugin upgrade exercise.
export const upgradeBaselineDsh = '0.4.0-alpha.1'
export function prepareUpgradeBaseline(directory) {
  assert(!process.env.DSH_ACCEPTANCE_RUNTIME_DIR, 'Upgrade baseline cannot supply a matrix receipt')
  return installRuntime(directory, 'dsh-auth-remote-upgrade-runtime', upgradeBaselineDsh)
}

async function installRuntime(directory, name, version, signal, role) {
  await mkdir(directory, { recursive: true })
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(directory)) !== directory) {
    throw new Error(`Runtime must be a real local directory: ${directory}`)
  }
  const manifestPath = join(directory, 'package.json')
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    manifest = {
      name,
      private: true,
      version: '0.0.0',
      packageManager: packageManifest.packageManager,
      dependencies: { '@deepseek-ai/dsh': version },
    }
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
  }
  if (manifest.dependencies?.['@deepseek-ai/dsh'] !== version) {
    throw new Error(`Runtime has the wrong DSH dependency: ${manifestPath}`)
  }
  checkPnpmVersion(directory)
  const workspacePath = join(directory, 'pnpm-workspace.yaml')
  try {
    await access(workspacePath)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    await writeFile(
      workspacePath,
      [
        'packages:',
        '  - .',
        'allowBuilds:',
        "  '@deepseek-ai/dsh-subprocess-local': true",
        "  '@google/genai': true",
        '  koffi: true',
        '  node-pty: true',
        '  protobufjs: true',
        '',
      ].join('\n'),
      { flag: 'wx' },
    )
  }
  const lockPath = join(directory, 'pnpm-lock.yaml')
  const lock = await readFile(lockPath, 'utf8').catch((error) => {
    if (error?.code === 'ENOENT') return ''
    throw error
  })
  const { parseAllDocuments } = await import('yaml')
  const documents = parseAllDocuments(lock)
  assert(
    documents.every((doc) => doc.errors.length === 0),
    `Invalid runtime lockfile: ${lockPath}`,
  )
  // The version probe can write a document that covers only pnpm itself.
  const locked = documents.some((doc) =>
    doc.hasIn(['importers', '.', 'dependencies', '@deepseek-ai/dsh']),
  )
  signal?.throwIfAborted()
  const install = spawn(
    'pnpm',
    [
      'install',
      '--package-import-method=copy',
      locked ? '--frozen-lockfile' : '--no-frozen-lockfile',
    ],
    {
      cwd: directory,
      stdio: 'inherit',
      detached: Boolean(signal),
    },
  )
  let stopping
  const abort = () => {
    stopping ??= stopProcessGroup(install)
    void stopping.catch(() => {})
  }
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  try {
    const [code] = await once(install, 'close')
    signal?.throwIfAborted()
    if (code !== 0) throw new Error(`Runtime install failed: ${directory}`)
  } finally {
    signal?.removeEventListener('abort', abort)
    if (signal) await (stopping ?? stopProcessGroup(install))
  }
  signal?.throwIfAborted()
  const bin = join(directory, 'node_modules/.bin/dsh')
  checkDshVersion(bin, version)
  if (process.env.DSH_ACCEPTANCE_RUNTIME_DIR) {
    const { recordRuntimeIdentity } = await import('./packed-artifact.mjs')
    await recordRuntimeIdentity(
      directory,
      version,
      {
        directory: process.env.DSH_ACCEPTANCE_RUNTIME_DIR,
        archiveSha256: process.env.DSH_ACCEPTANCE_ARCHIVE_SHA256,
        producerSha256:
          process.env.DSH_ACCEPTANCE_PRODUCER_SHA256 === 'none'
            ? null
            : process.env.DSH_ACCEPTANCE_PRODUCER_SHA256,
        primaryDsh: process.env.DSH_ACCEPTANCE_PRIMARY_DSH,
      },
      role,
    )
  }
  return bin
}

const verificationRootParent = join(project, '.cache')
export const verificationParent = join(verificationRootParent, 'verify-packed')
const verificationMarker = 'dsh-auth-remote packed verification root v1\n'

export async function requireRealDirectory(path) {
  const entry = await lstat(path)
  if (!entry.isDirectory() || entry.isSymbolicLink() || (await realpath(path)) !== path)
    throw new Error(`Expected a real local directory: ${path}`)
}

export async function assertVerificationRoot(root) {
  if (dirname(root) !== verificationRootParent || !/^v-[A-Za-z0-9]{6}$/u.test(basename(root)))
    throw new Error(`Invalid packed verification root: ${root}`)
  for (const directory of [project, verificationRootParent, verificationParent, root])
    await requireRealDirectory(directory)
  if ((await readFile(join(root, '.verify-root'), 'utf8')) !== verificationMarker)
    throw new Error(`Unmarked packed verification root: ${root}`)
}

export async function createVerificationRoot() {
  await requireRealDirectory(project)
  for (const directory of [verificationRootParent, verificationParent]) {
    await mkdir(directory, { recursive: true })
    await requireRealDirectory(directory)
  }
  // Keep the profile's Unix socket within Linux's limit in the default CI checkout.
  const root = await mkdtemp(join(verificationRootParent, 'v-'))
  await writeFile(join(root, '.verify-root'), verificationMarker, { flag: 'wx', mode: 0o600 })
  await assertVerificationRoot(root)
  return root
}

export function isolatedDshEnv(home) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    DSH_HOME: home,
    DSH_TELEMETRY_DISABLED: '1',
    // Keep isolated profiles from sharing writable inode metadata with HMR.
    pnpm_config_package_import_method: 'copy',
    LANG: 'C.UTF-8',
  }
}
