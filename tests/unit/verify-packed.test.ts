import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  parseArguments,
  assertRegisteredCoverage,
  requiredBrowserTestNames,
  sha256,
  suites,
  testCounts,
  unpackFiles,
  validateArchive,
} from '../../scripts/verify-packed.mjs'
import {
  assertVerificationRoot,
  createVerificationRoot,
  packageManifest,
  project,
  selectDshVerificationReleases,
  testedDshVersions,
} from '../../scripts/runtime.mjs'

async function fixture(manifest = packageManifest) {
  const directory = await mkdtemp(join(tmpdir(), 'packed-validation-'))
  const packageRoot = join(directory, 'package')
  await mkdir(join(packageRoot, 'dist/types'), { recursive: true })
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify(manifest))
  for (const file of [
    'index.js',
    'cli.js',
    'client.js',
    'login.js',
    'login.css',
    'types/index.d.ts',
  ])
    await writeFile(join(packageRoot, 'dist', file), 'fixture')
  const archive = join(directory, 'candidate.tgz')
  const pack = async (extra: string[] = []) => {
    const result = spawnSync('tar', ['-czf', archive, ...extra, '-C', directory, 'package'], {
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    return readFile(archive)
  }
  return {
    directory,
    packageRoot,
    pack,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}

test('packed archive rejects a wrong digest, identity, missing assets and hostile tar paths before consumption', async () => {
  const f = await fixture()
  try {
    const accepted = await f.pack()
    assert.equal(
      validateArchive(accepted, sha256(accepted), '0.2.1-rc.5').manifest.name,
      packageManifest.name,
    )
    assert.throws(
      () => validateArchive(accepted, '0'.repeat(64), '0.2.1-rc.5'),
      /SHA-256 mismatch/u,
    )
    await writeFile(
      join(f.packageRoot, 'package.json'),
      JSON.stringify({ ...packageManifest, name: 'wrong-package' }),
    )
    const wrongBytes = await f.pack()
    assert.throws(
      () => validateArchive(wrongBytes, sha256(wrongBytes), '0.2.1-rc.5'),
      /Wrong archive package name/u,
    )
    await writeFile(join(f.packageRoot, 'package.json'), JSON.stringify(packageManifest))
    await rm(join(f.packageRoot, 'dist/client.js'))
    const missing = await f.pack()
    assert.throws(
      () => validateArchive(missing, sha256(missing), '0.2.1-rc.5'),
      /Archive lacks dist\/client.js/u,
    )
    const escaping = await f.pack(['--transform=s,package,package/../../escape,'])
    assert.throws(() => unpackFiles(escaping), /canonical|Escaping/u)
    await symlink('/tmp', join(f.packageRoot, 'link'))
    const linkResult = spawnSync(
      'tar',
      ['-czf', join(f.directory, 'link.tgz'), '-C', f.directory, 'package/link'],
      { encoding: 'utf8' },
    )
    assert.equal(linkResult.status, 0, linkResult.stderr)
    const linkBytes = await readFile(join(f.directory, 'link.tgz'))
    assert.throws(() => unpackFiles(linkBytes), /Unsupported/u)
  } finally {
    await f.cleanup()
  }
})

test('suite and target selection fail closed, including actual Node zero-test output', async () => {
  const valid = [
    '--archive',
    '/tmp/candidate.tgz',
    '--sha256',
    'a'.repeat(64),
    '--dsh-version',
    '0.2.1-rc.5',
    '--suite',
    'cli',
  ]
  assert.deepEqual(parseArguments(valid).suites, ['cli'])
  assert.throws(() => parseArguments([...valid.slice(0, -1), 'unknown']), /Unknown suite/u)
  assert.throws(() => parseArguments([...valid.slice(0, -1), 'rc-bootstrap']), /Unknown suite/u)
  assert.throws(
    () => parseArguments([...valid.slice(0, -1), 'theme', '--test-name-pattern', 'one']),
    /one cli or browser suite/u,
  )
  assert.throws(
    () => parseArguments(valid.map((value) => (value === '0.2.1-rc.5' ? '0.2.1-rc.6' : value))),
    /exact dsh-version/u,
  )
  const directory = await mkdtemp(join(tmpdir(), 'packed-empty-'))
  try {
    const file = join(directory, 'one.test.mjs')
    await writeFile(file, "import { test } from 'node:test'; test('one actual test', () => {});\n")
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const run = (pattern: string) =>
      spawnSync(
        process.execPath,
        ['--test', '--test-reporter=tap', '--test-name-pattern=' + pattern, file],
        { encoding: 'utf8', env },
      )
    const positive = run('one actual test')
    assert.equal(positive.status, 0, positive.stderr)
    assert.equal(testCounts(positive.stdout).tests, 1)
    assert.deepEqual(testCounts(positive.stdout).testNames, ['one actual test'])
    const empty = run('^no such test$')
    assert.equal(empty.status, 0, empty.stderr)
    assert.throws(() => testCounts(empty.stdout, [file]), /zero tests/u)
    assert.throws(
      () => testCounts(positive.stdout.replace('# skipped 0', '# skipped 1')),
      /Unexpected skipped/u,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('verification roots require a real marked local directory and reject substituted roots', async () => {
  const root = await createVerificationRoot()
  try {
    await assertVerificationRoot(root)
    assert(
      Buffer.byteLength(join(root, 'h/profiles/web/auth-remote/admin.sock')) < 108,
      'verification management socket path exceeds Linux limit',
    )
    await assert.rejects(
      assertVerificationRoot('/tmp/arbitrary'),
      /Invalid packed verification root/u,
    )
    const ambient = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { ensureDevHome } from './scripts/dev-common.mjs'; await ensureDevHome()",
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, DSH_VERIFY_ROOT: root, DSH_HOME: '/tmp/unowned-profile' },
      },
    )
    assert.notEqual(ambient.status, 0)
    assert.match(ambient.stderr, /Refusing ambient DSH_HOME/u)
    await assert.rejects(lstat(join(root, 'h')), { code: 'ENOENT' })
    const saved = root + '-saved'
    await rename(root, saved)
    try {
      await symlink(saved, root)
      await assert.rejects(assertVerificationRoot(root), /real local directory/u)
    } finally {
      await rm(root, { force: true })
      await rename(saved, root)
    }
    await writeFile(join(root, '.verify-root'), 'unowned')
    await assert.rejects(assertVerificationRoot(root), /Unmarked/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('verification socket binds from a checkout as long as the default CI path', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'packed-path-'))
  const ciCheckout = join('/', 'home', 'runner', 'work', 'dsh-auth-remote', 'dsh-auth-remote')
  const checkout = join(
    directory,
    'x'.repeat(Math.max(1, Buffer.byteLength(ciCheckout) - Buffer.byteLength(directory) - 1)),
  )
  try {
    await mkdir(join(checkout, 'scripts'), { recursive: true })
    await copyFile('package.json', join(checkout, 'package.json'))
    for (const file of ['runtime.mjs', 'dsh-test-targets.mjs'])
      await copyFile(join('scripts', file), join(checkout, 'scripts', file))
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
          import assert from 'node:assert/strict'
          import { mkdir, rm } from 'node:fs/promises'
          import { createConnection, createServer } from 'node:net'
          import { dirname, join } from 'node:path'
          import { createVerificationRoot } from './scripts/runtime.mjs'
          const root = await createVerificationRoot()
          const server = createServer(connection => connection.end('ready'))
          try {
            const socket = join(root, 'h/profiles/web/auth-remote/admin.sock')
            const bytes = Buffer.byteLength(socket)
            assert(bytes < 108, 'verification management socket path exceeds Linux limit')
            await mkdir(dirname(socket), { recursive: true })
            await new Promise((resolve, reject) => {
              server.once('error', reject)
              server.listen(socket, resolve)
            })
            const response = await new Promise((resolve, reject) => {
              const client = createConnection(socket)
              let data = ''
              client.setEncoding('utf8')
              client.on('data', chunk => { data += chunk })
              client.once('error', reject)
              client.once('end', () => resolve(data))
            })
            assert.equal(response, 'ready')
            console.log(JSON.stringify({ bytes, response }))
          } finally {
            if (server.listening) await new Promise(resolve => server.close(resolve))
            await rm(root, { recursive: true, force: true })
          }
        `,
      ],
      { cwd: checkout, encoding: 'utf8', env, timeout: 10_000 },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).response, 'ready')
    assert(JSON.parse(result.stdout).bytes < 108)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('Alpha targets accumulate until an explicitly covering RC or stable release', () => {
  const releases = [
    { version: '8.1.0-rc.5' },
    { version: '8.2.0-alpha.1' },
    { version: '8.3.0-alpha.1' },
    { version: '8.2.0-alpha.2' },
  ]
  assert.deepEqual(
    selectDshVerificationReleases(releases),
    releases.map(({ version }) => version),
  )
  const rc = [...releases, { version: '8.2.0-rc.1', coveredAlphas: ['8.2.0-alpha.1'] }]
  assert.deepEqual(selectDshVerificationReleases(rc), [
    '8.1.0-rc.5',
    '8.3.0-alpha.1',
    '8.2.0-alpha.2',
    '8.2.0-rc.1',
  ])
  assert.deepEqual(
    selectDshVerificationReleases([...rc, { version: '8.2.0', coveredAlphas: ['8.2.0-alpha.2'] }]),
    ['8.1.0-rc.5', '8.3.0-alpha.1', '8.2.0-rc.1', '8.2.0'],
  )
  assert.deepEqual(
    selectDshVerificationReleases([
      ...rc,
      {
        version: '8.3.0',
        coveredAlphas: ['8.3.0-alpha.1', '8.2.0-alpha.2'],
      },
    ]),
    ['8.1.0-rc.5', '8.2.0-rc.1', '8.3.0'],
  )
  assert.throws(
    () =>
      selectDshVerificationReleases([
        ...rc,
        { version: '8.3.0', coveredAlphas: ['8.3.0-alpha.2'] },
      ]),
    /No earlier published Alpha/u,
  )
})

test('complete browser coverage permits only exact zero-registration exceptions and preserves specialized counts', () => {
  for (const version of testedDshVersions) {
    for (const file of [
      'host-release',
      'web-search-settings',
      'rc-navigation',
      'account-login',
      'startup-compatibility',
      'native-transport',
      'liveshare',
      'unexpected',
    ]) {
      const counts = {
        actualTests: 1,
        placeholderFiles: [join(project, `tests/browser/${file}.spec.ts`)],
        testNames: requiredBrowserTestNames(version),
      }
      const allowed = version === '0.2.1-rc.5' && ['host-release', 'liveshare'].includes(file)

      if (allowed) assert.doesNotThrow(() => assertRegisteredCoverage('browser', version, counts))
      else
        assert.throws(
          () => assertRegisteredCoverage('browser', version, counts),
          /Required file registered zero tests/u,
        )
    }
  }
  assert.throws(
    () =>
      assertRegisteredCoverage('browser', '0.2.1-rc.6', { actualTests: 1, placeholderFiles: [] }),
    /Unknown coverage target/u,
  )
  assert.throws(
    () =>
      assertRegisteredCoverage('host-release', '0.2.2-rc.1', {
        actualTests: 2,
        placeholderFiles: [],
      }),
    /specialized test count/u,
  )
  assert.throws(
    () =>
      assertRegisteredCoverage('account', '0.2.1-rc.5', {
        actualTests: 1,
        placeholderFiles: [join(project, 'tests/browser/account-login.spec.ts')],
      }),
    /Required file registered zero tests/u,
  )
})

test('complete browser coverage rejects missing mandatory cases even when every file has other tests', () => {
  const additional = ['0.2.2-rc.3', '0.2.2-rc.4', '0.2.2-rc.5']
  const merged = ['0.2.2-rc.2', ...additional]
  const newTargets = ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1']
  const providerTargets = [
    '0.3.0-rc.1',
    '0.3.0-rc.2',
    '0.3.0-rc.3',
    '0.3.0-rc.4',
    '0.3.0-rc.5',
    ...newTargets,
  ]
  const transport = ['0.2.2-rc.1', ...merged, ...providerTargets]
  const hostRelease =
    'native host-release prompt survives a real runtime switch and reload rechecks authentication and saved settings'
  for (const version of additional) assert(testedDshVersions.includes(version))
  for (const version of testedDshVersions) {
    const names = requiredBrowserTestNames(version)
    const provider = providerTargets.includes(version)
    assert.equal(
      names.includes(
        'public account sign-in uses the accepted preference and native permission lifetime',
      ),
      provider,
    )
    for (const title of [
      'native QR authorization issues a session in a separate browser',
      'native pairing authorization issues a session in a separate browser',
    ])
      assert.equal(names.includes(title), provider, title)
    for (const title of [
      'workspace directory stays in the browser on desktop loopback',
      'workspace directory stays in the browser behind a TLS proxy',
    ])
      assert.equal(
        names.includes(title),
        ['0.3.0-rc.4', '0.3.0-rc.5', ...newTargets].includes(version),
        title,
      )
    assert.equal(
      names.includes('native workspace editor preserves multiple folders and owner admission'),
      newTargets.includes(version),
    )
    assert.equal(
      names.includes(
        'liveshare: native viewer uploads files and images through session-scoped relay chunks',
      ),
      newTargets.includes(version),
    )
    for (const title of [
      'native credentials fail closed and recover after malformed YAML',
      'native credentials fail closed and recover after unsupported document version',
      'native credentials fail closed and recover after non-private file permissions',
      'native credentials fail closed and recover after credential path activation failure',
    ])
      assert.equal(names.includes(title), newTargets.includes(version), title)
    assert.equal(
      names.includes(
        'legacy remote login keeps password access and hides native device authorization',
      ),
      !provider,
    )
    for (const title of [
      'device lifecycle keeps native recognition, revocation and legacy session boundaries',
      'device management UI uses the native directory and protects device sign-out',
      'delegated sessions preserve native HTTPS admission and expire both transports',
      'delegated sessions preserve absolute deadlines across proxy, policy reload and restart',
    ])
      assert.equal(names.includes(title), provider, title)
    assert.equal(
      names.includes(
        'native reload after the Connection transition preserves authentication and saved settings',
      ),
      version === '0.3.0-rc.1',
    )
    assert.equal(
      names.includes(
        'native prompts across provider hosts preserve the original authentication and saved settings',
      ),
      provider && version !== '0.3.0-rc.1',
    )
    assert.equal(suites['host-release'].versions.includes(version), version !== '0.2.1-rc.5')
    for (const title of [
      'native account entry decoration preserves child ownership across client reloads',
      'native account notifications remain local across language and lifecycle changes',
    ])
      assert.equal(names.includes(title), merged.includes(version), `${version}: ${title}`)
    assert.equal(
      names.includes(
        'native Search and Fetch billing preserves settings and credential boundaries',
      ),
      merged.includes(version) && version !== '0.2.2-rc.5',
    )
    assert.equal(
      names.includes(
        'native Search provider automatic selection clears the override and survives restart',
      ),
      version === '0.2.2-rc.5' || provider,
    )
    assert.equal(
      names.includes(
        'native connection business Origin follows admission and survives configuration reload',
      ),
      transport.includes(version) && !provider,
    )
    assert.equal(
      names.includes(
        'native LiveShare Start and Status preserve the public Origin through admission and reload',
      ),
      provider,
    )
    assert.equal(
      names.includes(
        'liveshare: native viewer carrier and index retain non-owner transport and administrator client is inert',
      ),
      transport.includes(version),
    )
    assert.equal(
      names.some((title) => title.includes('real Owner PKCE login')),
      false,
    )
    if (additional.includes(version) || provider) {
      assert(suites['host-release'].versions.includes(version))
      for (const title of [
        ...(provider ? [] : [hostRelease]),
        `DSH ${version} exposes three native More menus, model controls and security behind a revocable remote session`,
        'Node HTTPS and HTTP forwarding preserve public authority and guarded transport',
        'native Settings updates the live Loader reference without replacing auth, lock or long connections and survives restart',
        'native HMR preserves preflight failures and cleans allocated replacement resources before rollback',
        'eight languages render login and native security tasks at desktop and narrow widths',
        'eight language dictionaries render the real manual account dialog and errors',
        'native resource caching retains asset and fallback ETags, immutable code and all session gates',
        'liveshare: native viewer carrier and index retain non-owner transport and administrator client is inert',
        'native settings security icon preserves host navigation and contribution lifecycle',
        ...['native-https', 'https-http-proxy'].flatMap((ingress) =>
          ['default', 'none'].map(
            (compression) =>
              `native mux ${ingress} ${compression} preserves native compression, expiry and revocation`,
          ),
        ),
      ])
        assert(names.includes(title), `${version}: ${title}`)
    }
    assert.doesNotThrow(() =>
      assertRegisteredCoverage('browser', version, {
        actualTests: names.length,
        placeholderFiles: [],
        testNames: names,
      }),
    )
    for (const missing of names) {
      const remaining = names.filter((name) => name !== missing)
      const cases = remaining
        .map((name, i) => `# Subtest: ${name}\nok ${i + 1} - ${name}`)
        .join('\n')
      const tap = `TAP version 13\n${cases}\n# tests ${remaining.length}\n# pass ${remaining.length}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`
      assert.throws(
        () => assertRegisteredCoverage('browser', version, testCounts(tap)),
        /Required browser test did not register/u,
      )
    }
  }
  assert.throws(
    () =>
      assertRegisteredCoverage('host-release', '0.2.2-rc.2', {
        actualTests: 1,
        placeholderFiles: [],
        testNames: ['a different test'],
      }),
    /Required browser test did not register/u,
  )
})
