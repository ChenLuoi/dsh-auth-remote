import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../../', import.meta.url))
const tokenSdk = join(project, 'tests/sdk/token')
const run = promisify(execFile)

export async function runTokenSdkSuite(suite: string): Promise<string> {
  const require = createRequire(join(tokenSdk, 'package.json'))
  for (const name of ['dsh-host-webserver', 'dsh-client-connection']) {
    assert.equal(require(`@deepseek-ai/${name}/package.json`).version, '0.2.2-rc.5', name)
  }
  const isolated = await mkdtemp(join(tmpdir(), 'auth-remote-token-sdk-'))
  try {
    for (const path of [
      'package.json',
      'tsconfig.json',
      'src',
      'dist',
      'tests/helpers/account-platform.ts',
      'tests/helpers/native-http.ts',
      'tests/helpers/proxy.ts',
      'tests/fixtures/tls',
    ]) {
      const destination = join(isolated, path)
      await mkdir(dirname(destination), { recursive: true })
      await cp(join(project, path), destination, { recursive: true })
    }
    const integration = join(isolated, 'tests/integration')
    await mkdir(integration, { recursive: true })
    const file = join(integration, suite)
    await cp(join(tokenSdk, 'suites', suite), file)
    await symlink(join(tokenSdk, 'node_modules'), join(isolated, 'node_modules'), 'dir')
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const { stdout } = await run(
      process.execPath,
      ['--import', 'tsx', '--test', '--test-reporter=tap', file],
      { cwd: isolated, env, maxBuffer: 4 * 1024 * 1024 },
    ).catch((error: Error & { stdout?: string; stderr?: string }) => {
      throw new Error(`Token SDK ${suite} failed\n${error.stdout ?? ''}${error.stderr ?? ''}`, {
        cause: error,
      })
    })
    assert.match(stdout, /^# pass [1-9]\d*$/mu)
    for (const key of ['fail', 'cancelled', 'skipped', 'todo']) {
      assert.match(stdout, new RegExp(`^# ${key} 0$`, 'mu'))
    }
    return stdout
  } finally {
    await rm(isolated, { recursive: true, force: true })
  }
}
