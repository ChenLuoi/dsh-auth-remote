import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const sdk = join(project, 'tests/sdk/rc5')
const release = '0.3.0-rc.5'
const rootManifest = createRequire(join(project, 'package.json'))
const { dependencies, devDependencies } = rootManifest('./package.json')
const { dependencies: pinned } = rootManifest(join(sdk, 'package.json'))
// Notifications are part of the account package on this SDK.
const sdkNames = Object.keys(devDependencies).filter(
  (name) =>
    name.startsWith('@deepseek-ai/') && name !== '@deepseek-ai/dsh-deepseek-account-notifications',
)
assert.deepEqual(Object.keys(pinned).sort(), sdkNames.sort())

const sdkPackages = {}
const store = await realpath(join(project, 'node_modules/.pnpm'))
for (const name of sdkNames) {
  const expected =
    {
      '@deepseek-ai/cordis': '4.2.1',
      '@deepseek-ai/schemastery': '3.20.1',
    }[name] ?? release
  assert.equal(pinned[name], expected, name)
  const manifest = await realpath(join(sdk, 'node_modules', name, 'package.json'))
  assert(manifest.startsWith(store + sep), `RC SDK package is outside the workspace store: ${name}`)
  const actual = JSON.parse(await readFile(manifest, 'utf8'))
  assert.equal(actual.name, name)
  assert.equal(actual.version, expected, name)
  sdkPackages[name] = dirname(manifest)
}

const isolated = await mkdtemp(join(tmpdir(), 'dsh-sdk-rc5-'))
try {
  for (const entry of [
    'src',
    'package.json',
    'tsconfig.json',
    'tsconfig.host.json',
    'tsconfig.client.json',
  ])
    await cp(join(project, entry), join(isolated, entry), { recursive: true })
  const modules = join(isolated, 'node_modules')
  const isolatedRequire = createRequire(join(isolated, 'package.json'))
  const sdkAndShared = {
    ...sdkPackages,
    ...Object.fromEntries(
      [
        '@types/node',
        '@types/react',
        '@types/qrcode',
        '@types/semver',
        'react',
        'qrcode',
        'semver',
      ].map((name) => [name, dirname(rootManifest.resolve(name + '/package.json'))]),
    ),
  }
  for (const [name, source] of Object.entries(sdkAndShared)) {
    const expected = pinned[name] ?? devDependencies[name] ?? dependencies[name]
    const actual = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
    assert.equal(actual.name, name)
    assert.equal(actual.version, expected, name)
    const destination = join(modules, name)
    await mkdir(dirname(destination), { recursive: true })
    await symlink(source, destination, 'dir')
    assert.equal(
      await realpath(isolatedRequire.resolve(name + '/package.json')),
      await realpath(join(source, 'package.json')),
      name,
    )
  }

  // Connection declares Typert as a development dependency. Pin that lookup to
  // the RC declarations while letting NodeNext resolve declared transitive types.
  const typertName = '@deepseek-ai/dsh-typert-protocol'
  const typert = sdkPackages[typertName]
  const { types } = JSON.parse(await readFile(join(typert, 'package.json'), 'utf8'))
  const hostConfigPath = join(isolated, 'tsconfig.host.json')
  const hostConfig = JSON.parse(await readFile(hostConfigPath, 'utf8'))
  hostConfig.compilerOptions.paths = {
    ...hostConfig.compilerOptions.paths,
    [typertName]: [join(typert, types)],
  }
  await writeFile(hostConfigPath, JSON.stringify(hostConfig))

  const required = {
    host: ['dsh-host-webserver', 'dsh-typert-protocol'],
    client: ['dsh-client-ui-settings', 'dsh-client-ui-slots', 'dsh-client-connection'],
  }
  for (const [surface, checks] of Object.entries(required)) {
    const result = spawnSync(
      process.execPath,
      [
        rootManifest.resolve('typescript/bin/tsc'),
        '-p',
        `tsconfig.${surface}.json`,
        '--noEmit',
        '--listFiles',
        // Browser declarations import SDK siblings through development dependencies.
        ...(surface === 'client' ? ['--preserveSymlinks'] : []),
      ],
      { cwd: isolated, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
    )
    if (result.error) throw result.error
    if (result.status !== 0) process.stderr.write(result.stderr + result.stdout)
    assert.equal(result.status, 0, `DSH ${release} ${surface} SDK type check failed`)
    const inputs = result.stdout.split(/\r?\n/u)
    assert(
      !inputs.some((file) =>
        /@deepseek-ai\+(?:dsh-[^/@]+@0\.4\.0-alpha\.1|cordis@4\.2\.2-alpha\.3|schemastery@3\.20\.2-alpha\.3)/u.test(
          file,
        ),
      ),
      `DSH ${release} ${surface} compiler loaded Alpha SDK declarations`,
    )
    for (const name of checks) {
      const packageName = `@deepseek-ai/${name}`
      const prefixes = [sdkPackages[packageName], join(modules, packageName)]
      assert(
        inputs.some((file) => prefixes.some((prefix) => file.startsWith(prefix + sep))),
        `DSH ${release} ${surface} compiler did not resolve ${packageName}`,
      )
    }
    console.log(`DSH ${release} ${surface} SDK types verified (${checks.join(', ')})`)
  }
} finally {
  await rm(isolated, { recursive: true, force: true })
}
