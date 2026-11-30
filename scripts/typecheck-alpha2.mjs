import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { project } from './runtime.mjs'

const target = process.argv[2] ?? 'alpha2'
assert(target === 'alpha2' || target === 'alpha3', `Unknown DSH SDK ${target}`)
const sdk = join(project, 'tests/sdk', target)
const { dependencies } = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8'))
const { devDependencies } = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
const release = dependencies['@deepseek-ai/dsh-host-webserver']
const versions = {
  '@types/node': devDependencies['@types/node'],
  '@types/qrcode': devDependencies['@types/qrcode'],
  '@types/semver': devDependencies['@types/semver'],
  '@types/react': devDependencies['@types/react'],
  react: devDependencies.react,
  ...dependencies,
}
const isolated = await mkdtemp(join(tmpdir(), 'dsh-auth-remote-sdk-'))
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
  await mkdir(join(modules, '@deepseek-ai'), { recursive: true })
  await mkdir(join(modules, '@types'))
  const require = createRequire(join(isolated, 'package.json'))
  for (const [name, version] of Object.entries(versions)) {
    const installed = join(Object.hasOwn(dependencies, name) ? sdk : project, 'node_modules', name)
    const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
    assert.equal(manifest.name, name)
    assert.equal(manifest.version, version, name)
    await symlink(installed, join(modules, name))
    assert.equal(
      await realpath(require.resolve(`${name}/package.json`)),
      await realpath(join(installed, 'package.json')),
      name,
    )
  }
  for (const name of ['semver', 'qrcode'])
    await symlink(join(project, 'node_modules', name), join(modules, name))
  console.log(
    `DSH ${release} isolated React ${versions.react}, @types/react ${versions['@types/react']}`,
  )
  for (const surface of ['host', 'client']) {
    // Published frontend modules reference sibling SDK declarations through
    // development dependencies. Resolve these against the exact SDK above.
    const checked = spawnSync(
      process.execPath,
      [
        join(project, 'node_modules/typescript/bin/tsc'),
        '-p',
        `tsconfig.${surface}.json`,
        '--noEmit',
        ...(surface === 'client' ? ['--preserveSymlinks'] : []),
      ],
      { cwd: isolated, stdio: 'inherit' },
    )
    if (checked.error) throw checked.error
    assert.equal(checked.status, 0, `DSH ${release} ${surface} SDK type check failed`)
    console.log(`DSH ${release} ${surface} SDK types verified`)
  }
} finally {
  await rm(isolated, { recursive: true, force: true })
}
