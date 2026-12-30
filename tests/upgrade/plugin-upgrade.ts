import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { expect, type Browser, type Page } from '@playwright/test'
import { checkProducerIdentity } from '../../scripts/packed-artifact.mjs'
import {
  checkDshVersion,
  upgradeBaselineDsh as baselineDsh,
  isolatedDshEnv,
  packageName,
  project,
  requireRealDirectory,
} from '../../scripts/runtime.mjs'
import { sha256, unpackFiles } from '../../scripts/verify-packed.mjs'
import { sessionHash } from '../../src/auth/sessions.js'
import { TOTP_PERIOD_MS, totpCode } from '../../src/auth/totp.js'
import {
  AUTH_BASE,
  AUTH_COOKIE,
  type LoginResponse,
  type MeResponse,
} from '../../src/shared/auth-contract.js'
import { DAY_MS } from '../../src/shared/delegation.js'
import { DEVICE_LOGOUT_PATH } from '../../src/shared/device-management.js'
import { LOCK_FILE, STATE_DIR, STATE_FILE } from '../../src/storage/lock.js'
import { type SessionRecord, validateState } from '../../src/storage/state.js'
import { deviceDirectory } from '../fixtures/remote-alpha2/packed-session-check.js'
import { assertNoListener } from '../helpers/host-refusal.mjs'
import { assertInstalledCandidate } from '../helpers/installed-candidate.mjs'
import { nativeCertPath, nativeHttp, nativeKeyPath, nativeRpc } from '../helpers/native-http.js'
import { packedAdmin, packedCommand, packedProfile } from '../helpers/packed-runtime.js'
import { launchBrowser } from '../helpers/runtime.js'

const publishedVersion = '0.5.2'
const candidateVersion = '0.5.3'
const publishedDigest = 'a60021b3c760a008883f0a5085278c0ccfbea468b965791424d1e9873cb8af8d'
export const upgradeTargets = ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1'] as const
type Target = (typeof upgradeTargets)[number] | typeof baselineDsh

export function parseUpgradeOptions(args: string[]) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      'from-archive': { type: 'string' },
      archive: { type: 'string' },
      sha256: { type: 'string' },
    },
  })
  assert.equal(tokens.length, 3, 'Expected each of --from-archive, --archive and --sha256 once')
  assert(
    values['from-archive'] && values.archive && values.sha256,
    'All three upgrade arguments are required',
  )
  assert.match(values.sha256, /^[a-f0-9]{64}$/u, 'Expected a lowercase SHA-256 digest')
  const fromArchive = resolve(values['from-archive'])
  const archive = resolve(values.archive)
  assert.notEqual(fromArchive, archive, 'Published and candidate paths must differ')
  return { fromArchive, archive, digest: values.sha256 }
}

export function verifyUpgradeArchive(
  bytes: Buffer,
  name: string,
  digest: string,
  role: 'published' | 'candidate',
) {
  const version = role === 'published' ? publishedVersion : candidateVersion
  assert.equal(name, `${packageName}-${version}.tgz`, `Unexpected ${role} archive filename`)
  assert.equal(
    sha256(bytes),
    role === 'published' ? publishedDigest : digest,
    `${role} archive digest differs`,
  )
  const files = unpackFiles(bytes)
  const descriptor = files.get('package.json')
  assert(descriptor, `${role} archive lacks a manifest`)
  const manifest = JSON.parse(descriptor.toString())
  assert.equal(manifest.name, packageName, `Wrong ${role} package name`)
  assert.equal(manifest.version, version, `Wrong ${role} version`)
  for (const target of role === 'published' ? [baselineDsh] : upgradeTargets)
    assert.equal(
      manifest.dsh?.compatibility?.dshReleases?.[target],
      'compatible',
      `${role} archive does not declare ${target}`,
    )
  return files
}

async function privateDirectory(parent: string, prefix: string) {
  await requireRealDirectory(parent)
  const path = await mkdtemp(join(parent, prefix))
  await requireRealDirectory(path)
  assert.equal((await stat(path)).mode & 0o777, 0o700, 'Upgrade directory must be private')
  return path
}

export async function assertUpgradeProfile(home: string, profile: string) {
  await requireRealDirectory(home)
  assert.equal(profile, join(home, 'profiles/web'), 'Expected the isolated web profile')
  await requireRealDirectory(join(home, 'profiles'))
  await requireRealDirectory(profile)
  assert.equal((await stat(home)).mode & 0o777, 0o700, 'Upgrade home must be private')
}

type Runtime = { version: Target; bin: string; lockSha256: string }
const phases = [
  'published runtime preparation',
  'target runtime preparation',
  'published installation and enrollment',
  'published state migration and device samples',
  'candidate plugin install on the stopped profile',
  'candidate device, settings and session continuity',
  'candidate password, replay protection and backup codes',
] as const
type Phase = (typeof phases)[number]
type InstalledVersions = { fromVersion: string; toVersion: string }
type UpgradeResult = {
  durationMs: number
  phase: Phase
} & (
  | { outcome: 'failed'; to: Runtime | { version: Target; lockSha256?: undefined } }
  | { outcome: 'passed'; to: Runtime; installed: InstalledVersions }
)

/** Keep reports independent of the verifier and free of credentials and absolute paths. */
export function upgradeReport(
  digest: string,
  producerSha256: string,
  from: Runtime | undefined,
  outcomes: UpgradeResult[],
) {
  const digestPattern = /^[a-f0-9]{64}$/u
  for (const hash of [digest, producerSha256]) assert.match(hash, digestPattern)
  if (from) {
    assert.equal(from.version, baselineDsh)
    assert.match(from.lockSha256, digestPattern)
  }
  assert(outcomes.length <= upgradeTargets.length)
  for (const [index, entry] of outcomes.entries()) {
    assert.equal(entry.to.version, upgradeTargets[index])
    if (entry.to.lockSha256 !== undefined) assert.match(entry.to.lockSha256, digestPattern)
    assert(Number.isSafeInteger(entry.durationMs) && entry.durationMs >= 0)
    assert(phases.includes(entry.phase) && ['passed', 'failed'].includes(entry.outcome))
    if (entry.outcome === 'passed') {
      assert(from)
      assert.equal(entry.phase, phases.at(-1))
      assert.equal(entry.installed.fromVersion, publishedVersion)
      assert.equal(entry.installed.toVersion, candidateVersion)
    }
  }
  return {
    kind: 'plugin-upgrade',
    status:
      outcomes.length === upgradeTargets.length &&
      outcomes.every((entry) => entry.outcome === 'passed')
        ? 'passed'
        : 'failed',
    from: {
      package: `${packageName}@${publishedVersion}`,
      sha256: publishedDigest,
      dsh: baselineDsh,
      executable: from ? `${from.version}/node_modules/.bin/dsh` : null,
      runtimeLockSha256: from?.lockSha256 ?? null,
    },
    to: { package: `${packageName}@${candidateVersion}`, sha256: digest, producerSha256 },
    paths: outcomes.map((entry) => ({
      fromDsh: baselineDsh,
      toDsh: entry.to.version,
      executable:
        entry.to.lockSha256 === undefined ? null : `${entry.to.version}/node_modules/.bin/dsh`,
      runtimeLockSha256: entry.to.lockSha256 ?? null,
      durationMs: entry.durationMs,
      outcome: entry.outcome,
      phase: entry.phase,
      ...(entry.outcome === 'passed'
        ? {
            installed: {
              fromVersion: entry.installed.fromVersion,
              toVersion: entry.installed.toVersion,
            },
          }
        : {}),
    })),
  }
}

async function vacantPort() {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>((done) => listener.close(() => done()))
  return address.port
}

function pluginToken(response: Awaited<ReturnType<typeof nativeHttp>>): string {
  const cookies = response.headers['set-cookie']
  assert(
    cookies?.length === 1 && cookies[0]?.includes('; Secure') && cookies[0].includes('; HttpOnly'),
    'Expected a secure plugin Cookie',
  )
  const match = new RegExp(`^${AUTH_COOKIE}=([A-Za-z0-9_-]{43});`, 'u').exec(cookies[0])
  assert(match?.[1], 'Expected only the plugin session Cookie')
  return match[1]
}

async function freshTotp(secret: string, lastUsedStep: number | null) {
  const current = Math.floor(Date.now() / TOTP_PERIOD_MS)
  const step = Math.max(current, (lastUsedStep ?? -1) + 1)
  if (step > current + 1) await delay((step - 1) * TOTP_PERIOD_MS - Date.now() + 150)
  return totpCode(secret, step)
}

function assertSameSession(before: SessionRecord, after: SessionRecord | undefined, label: string) {
  assert(
    after &&
      before.source === after.source &&
      before.accountId === after.accountId &&
      before.securityVersion === after.securityVersion &&
      before.createdAt === after.createdAt &&
      before.expiresAt === after.expiresAt &&
      before.device?.loginId === after.device?.loginId &&
      before.device?.deviceId === after.device?.deviceId &&
      (before.device === null) === (after.device === null),
    `${label} session identity, device or deadlines changed`,
  )
}

async function exerciseUpgrade(
  from: Runtime,
  to: Runtime,
  input: ReturnType<typeof parseUpgradeOptions>,
  oldFiles: Map<string, Buffer>,
  newFiles: Map<string, Buffer>,
  mark: (phase: Phase) => void,
) {
  const port = await vacantPort()
  const origin = `https://native.test:${port}`
  const address = `https://127.0.0.1:${port}`
  const external = { origin, host: new URL(origin).host, servername: 'localhost' }
  const config = {
    publicUrl: origin,
    sessionHours: 12,
    requireTotp: false,
    manualAccountLogin: true,
  }
  const f = await packedProfile(config, false, { binary: from.bin, archive: input.fromArchive })
  let host: ReturnType<typeof packedCommand> | undefined
  let browser: Browser | undefined
  const password = randomBytes(24).toString('base64url')
  const username = 'owner'
  const statePath = join(f.profile, STATE_DIR, STATE_FILE)
  const lock = join(f.profile, STATE_DIR, LOCK_FILE)
  const patch = join(f.profile, 'cordis.patch.yml')
  const state = async () => {
    const raw = JSON.parse(await readFile(statePath, 'utf8'))
    assert.equal(raw.schemaVersion, 3)
    return validateState(raw)
  }
  const auth = (path: string, token?: string, data?: unknown) =>
    nativeHttp(address, path, {
      ...external,
      ...(token ? { cookie: `${AUTH_COOKIE}=${token}` } : {}),
      ...(data !== undefined ? { method: 'POST', body: JSON.stringify(data) } : {}),
    })
  const post = (endpoint: string, data: unknown, token?: string) =>
    auth(`${AUTH_BASE}/${endpoint}`, token, data)
  const session = async (token: string): Promise<MeResponse> => {
    const response = await auth(`${AUTH_BASE}/me`, token)
    assert.equal(response.status, 200)
    return JSON.parse(response.body)
  }
  const getRecord = async (token: string) => (await state()).sessions[sessionHash(token)]
  const rpc = async (name: string, args: Record<string, unknown>, token: string) => {
    const response = await nativeRpc(address, name, args, {
      ...external,
      cookie: `${AUTH_COOKIE}=${token}`,
    })
    assert.equal(response.status, 200, name)
    const { result } = JSON.parse(response.body)
    assert(result?.ok, `Protected ${name} was refused`)
    return result.value
  }
  const installed = async (files: Map<string, Buffer>) => {
    const directory = await realpath(join(f.profile, 'node_modules', packageName))
    await assertInstalledCandidate(directory, f.home, files)
    return JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).version as string
  }
  const start = async (runtime: Runtime) => {
    checkDshVersion(runtime.bin, runtime.version)
    const active = packedCommand(
      f.home,
      [
        'web',
        '--no-open',
        '--port',
        String(port),
        '--tls-cert',
        nativeCertPath,
        '--tls-key',
        nativeKeyPath,
      ],
      f.cwd,
      {},
      runtime.bin,
    )
    host = active
    await expect
      .poll(
        async () => {
          assert.equal(active.child.exitCode, null, `DSH ${runtime.version} exited during startup`)
          return (await auth(`${AUTH_BASE}/ready`).catch(() => null))?.status
        },
        { timeout: 30_000 },
      )
      .toBe(200)
  }
  const stop = async () => {
    await host?.stop()
    host = undefined
    await assertNoListener(port)
    await assert.rejects(lstat(lock), { code: 'ENOENT' })
  }
  const mfa = async (code: string) => {
    const response = await post('login', { username, password })
    assert.equal(response.status, 200)
    const pending = JSON.parse(response.body) as LoginResponse
    assert(pending.kind === 'mfa', 'Expected the original account to require TOTP')
    assert.equal(response.headers['set-cookie'], undefined)
    return post('mfa/verify', { challenge: pending.challenge, code })
  }
  const makePage = async () => {
    const context = await browser!.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' })
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await context.addInitScript({
      path: fileURLToPath(new URL('../fixtures/liveshare-client-observer.js', import.meta.url)),
    })
    return context.newPage()
  }
  const browserToken = async (page: Page) => {
    const cookies = await page.context().cookies(origin)
    const token = cookies.find(({ name }) => name === AUTH_COOKIE)
    assert(token?.secure && token.httpOnly)
    return token.value
  }
  const device = async (page: Page) => {
    await page.waitForFunction(() => !!(window as any).__authRemoteContext, undefined, {
      timeout: 20_000,
    })
    let deviceId: string | null = null
    await expect
      .poll(
        async () => {
          deviceId = (await deviceDirectory(page))?.currentDeviceId ?? null
          return deviceId !== null
        },
        { timeout: 20_000 },
      )
      .toBe(true)
    assert(deviceId, 'Expected a recognized native device')
    return deviceId as string
  }

  try {
    mark('published installation and enrollment')
    await assertUpgradeProfile(f.home, f.profile)
    const fromVersion = await installed(oldFiles)
    assert.equal(fromVersion, publishedVersion)
    await packedAdmin(
      f.home,
      'init',
      [
        ['Username: ', username],
        ['Password: ', password],
        ['Enter password again: ', password],
      ],
      from.bin,
    )
    await start(from)
    const bootstrap = pluginToken(await post('login', { username, password }))
    const started = await post('totp/start', { password }, bootstrap)
    assert.equal(started.status, 200)
    const binding = JSON.parse(started.body) as { secret: string; challenge: string }
    const bound = await post(
      'totp/confirm',
      {
        challenge: binding.challenge,
        code: totpCode(binding.secret, Math.floor(Date.now() / TOTP_PERIOD_MS)),
      },
      bootstrap,
    )
    assert.equal(bound.status, 200)
    const { backupCodes } = JSON.parse(bound.body) as { backupCodes: string[] }
    assert(backupCodes.length >= 2)
    const legacy = pluginToken(await mfa(backupCodes[0]!))
    const enrolled = await session(legacy)
    assert(enrolled.totpEnabled)
    await stop()

    mark('published state migration and device samples')
    const v3 = await state()
    assert.equal(Object.keys(v3.sessions).length, 1)
    const { device: _device, ...unregistered } = v3.sessions[sessionHash(legacy)]!
    const v2 = Buffer.from(
      JSON.stringify({
        ...v3,
        schemaVersion: 2,
        sessions: { [sessionHash(legacy)]: unregistered },
      }) + '\n',
    )
    await writeFile(statePath, v2, { mode: 0o600 })
    await start(from)
    const backup = join(f.profile, STATE_DIR, 'auth-state.v2.json')
    assert(
      (await readFile(backup)).equals(v2),
      'Published migration did not retain the original bytes',
    )
    assert.equal((await stat(backup)).mode & 0o777, 0o600)
    assert.equal((await getRecord(legacy))?.device, null)

    browser = await launchBrowser([
      '--no-proxy-server',
      '--host-resolver-rules=MAP native.test 127.0.0.1',
    ])
    const owner = await makePage()
    const nextCode = async () =>
      freshTotp(binding.secret, (await state()).account!.totp!.lastUsedStep)
    const a = pluginToken(await mfa(await nextCode()))
    await owner
      .context()
      .addCookies([{ name: AUTH_COOKIE, value: a, url: origin, secure: true, httpOnly: true }])
    await owner.goto(origin)
    const ownerDevice = await device(owner)
    const qr = async () => {
      const issued = await post(
        'delegation',
        { requestId: randomUUID(), days: 3, code: await nextCode() },
        a,
      )
      assert.equal(issued.status, 200)
      const ticket = JSON.parse(issued.body).result as { url: string }
      const page = await makePage()
      await page.goto(ticket.url, { waitUntil: 'commit' })
      await page.waitForURL(
        (url) => url.origin === origin && url.pathname === '/' && !url.search && !url.hash,
      )
      const id = await device(page)
      return { page, token: await browserToken(page), id }
    }
    const delegated = await qr()
    const revoked = await qr()
    assert.equal(new Set([ownerDevice, delegated.id, revoked.id]).size, 3)
    const logout = await auth(DEVICE_LOGOUT_PATH, a, {
      requestId: randomUUID(),
      deviceId: revoked.id,
      confirmed: true,
      code: await nextCode(),
    })
    assert.equal(logout.status, 200)
    assert.equal(JSON.parse(logout.body).status, 'completed')
    assert.equal((await auth(`${AUTH_BASE}/me`, revoked.token)).status, 401)
    await revoked.page.context().close()

    const settings = async () => {
      const { namespaces } = await rpc('settings/describe', {}, a)
      const descriptor = namespaces.find((entry: { ns: string }) => entry.ns === 'auth-remote')
      assert(
        descriptor && Number.isSafeInteger(descriptor.revision),
        'Expected the original plugin Settings namespace',
      )
      return descriptor
    }
    const desc = await settings()
    await rpc(
      'settings/mutate',
      {
        ns: desc.ns,
        ops: [{ op: 'set', path: ['manualAccountLogin'], value: false }],
        expectedRevision: desc.revision,
      },
      a,
    )
    assert.equal((await settings()).value.manualAccountLogin, false)
    assert(
      /manualAccountLogin: false/u.test(await readFile(patch, 'utf8')),
      'Settings were not persisted in the published profile',
    )
    const position = await state()
    const samples = [a, delegated.token, legacy].map(
      (token) => position.sessions[sessionHash(token)]!,
    )
    assert(samples.every(Boolean), 'Expected three live samples before updating the plugin')
    assert(samples[0]?.source === 'password' && samples[0].device?.deviceId === ownerDevice)
    assert(samples[1]?.source === 'delegated' && samples[1].device?.deviceId === delegated.id)
    assert.equal(samples[1]!.expiresAt - samples[1]!.createdAt, 3 * DAY_MS)
    assert(samples[2]?.source === 'password' && samples[2].device === null)
    assert(
      !position.sessions[sessionHash(revoked.token)],
      'Revoked session remains in the published store',
    )
    assert.equal(position.account?.totp?.backupCodeHashes.length, backupCodes.length - 1)
    await stop()

    mark('candidate plugin install on the stopped profile')
    const bytes = await readFile(statePath)
    await assertUpgradeProfile(f.home, f.profile)
    const update = await packedCommand(
      f.home,
      ['plugin', '--profile', 'web', 'add', input.archive],
      f.cwd,
      {},
      to.bin,
    ).done
    assert.equal(update.code, 0, 'Native dsh plugin add failed')
    const toVersion = await installed(newFiles)
    assert.equal(toVersion, candidateVersion)
    assert(
      (await readFile(statePath)).equals(bytes),
      'Native install changed the plugin auth store before startup',
    )
    await assert.rejects(lstat(lock), { code: 'ENOENT' })

    mark('candidate device, settings and session continuity')
    await start(to)
    const restored = await state()
    assert(
      JSON.stringify(restored.account) === JSON.stringify(position.account),
      'Account, TOTP or backup records changed during upgrade',
    )
    assert(!restored.sessions[sessionHash(revoked.token)], 'Revoked session was restored')
    await Promise.all([owner.goto(origin), delegated.page.goto(origin)])
    assert(
      (await device(owner)) === ownerDevice && (await device(delegated.page)) === delegated.id,
      'Native device identities changed',
    )
    assert(
      (await browserToken(owner)) === a && (await browserToken(delegated.page)) === delegated.token,
      'A/B had to obtain new plugin Cookies',
    )
    for (const [index, token] of [a, delegated.token, legacy].entries()) {
      assertSameSession(samples[index]!, await getRecord(token), ['A', 'B', 'legacy'][index]!)
      const active = await session(token)
      assert.equal(active.expiresAt, samples[index]?.expiresAt)
      assert.equal(active.createdAt, samples[index]?.createdAt)
      assert(active.totpEnabled)
      await rpc('settings/describe', {}, token)
    }
    assert.equal((await session(a)).deviceManagement?.canLogout, true)
    assert.equal((await session(delegated.token)).deviceManagement?.canLogout, false)
    assert.equal((await session(legacy)).deviceManagement?.registration, 'unregistered')
    const bDirectory = await deviceDirectory(delegated.page)
    assert(
      bDirectory?.devices.length === 1 && bDirectory.devices[0]?.id === delegated.id,
      'B saw unrelated devices',
    )
    assert.equal(JSON.parse((await auth(`${AUTH_BASE}/delegation`, a)).body).canAuthorize, true)
    assert.equal(
      JSON.parse((await auth(`${AUTH_BASE}/delegation`, delegated.token)).body).canAuthorize,
      false,
    )
    assert.equal(
      (await post('delegation', { requestId: randomUUID(), days: 1 }, delegated.token)).status,
      401,
    )
    const deviceCommand = (deviceId: string) => ({
      requestId: randomUUID(),
      deviceId,
      confirmed: true,
    })
    assert.equal(
      (await auth(DEVICE_LOGOUT_PATH, delegated.token, deviceCommand(ownerDevice))).status,
      401,
    )
    const unregisteredLogout = await auth(DEVICE_LOGOUT_PATH, legacy, deviceCommand(delegated.id))
    assert.equal(unregisteredLogout.status, 409)
    assert.equal(JSON.parse(unregisteredLogout.body).error, 'device_not_identified')
    assert.equal((await auth('/index.html', revoked.token)).status, 401)
    assert.equal(
      (
        await nativeRpc(
          address,
          'settings/describe',
          {},
          { ...external, cookie: `${AUTH_COOKIE}=${revoked.token}` },
        )
      ).status,
      401,
    )
    assert.equal((await settings()).value.manualAccountLogin, false)
    assert(
      /manualAccountLogin: false/u.test(await readFile(patch, 'utf8')),
      'Saved Settings were lost on upgrade',
    )
    assert((await readFile(backup)).equals(v2), 'Legacy migration backup changed on upgrade')

    mark('candidate password, replay protection and backup codes')
    assert.equal((await post('login', { username, password: 'incorrect password' })).status, 401)
    const usedBackup = await mfa(backupCodes[0]!)
    assert.equal(usedBackup.status, 401)
    assert.equal(JSON.parse(usedBackup.body).error, 'invalid_factor')
    assert.equal(usedBackup.headers['set-cookie'], undefined)
    await session(pluginToken(await mfa(backupCodes[1]!)))
    const counter = await nextCode()
    await session(pluginToken(await mfa(counter)))
    const replay = await mfa(counter)
    assert.equal(replay.status, 401)
    assert.equal(JSON.parse(replay.body).error, 'invalid_factor')
    assert.equal(replay.headers['set-cookie'], undefined)
    assert.equal((await state()).account?.totp?.backupCodeHashes.length, backupCodes.length - 2)
    return { fromVersion, toVersion }
  } finally {
    try {
      try {
        await browser?.close()
      } finally {
        await host?.stop()
      }
    } finally {
      await f.cleanup()
    }
  }
}

async function prepareRuntime(root: string, evidence: string, version: Target): Promise<Runtime> {
  const directory = join(root, version)
  const entry = new URL('../../scripts/runtime.mjs', import.meta.url).href
  const source = `
    const [entry, directory, version] = process.argv.slice(1)
    const { prepareDshRuntime, prepareUpgradeBaseline, upgradeBaselineDsh } = await import(entry)
    if (version === upgradeBaselineDsh) await prepareUpgradeBaseline(directory)
    else await prepareDshRuntime(directory, 'dsh-auth-remote-upgrade-runtime', version)
  `
  const log = await open(join(evidence, `runtime-${version}.log`), 'wx', 0o600)
  try {
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', source, entry, directory, version],
      {
        cwd: root,
        env: {
          ...isolatedDshEnv(root),
          ...Object.fromEntries(
            ['XDG_CACHE_HOME', 'npm_config_store_dir', 'npm_config_prefer_offline']
              .filter((name) => process.env[name] !== undefined)
              .map((name) => [name, process.env[name]]),
          ),
        },
        stdio: ['ignore', log.fd, log.fd],
      },
    )
    const [code] = await once(child, 'close')
    assert.equal(code, 0, `Could not prepare exact DSH ${version} for the isolated upgrade`)
  } finally {
    await log.close()
  }
  const bin = join(directory, 'node_modules/.bin/dsh')
  checkDshVersion(bin, version)
  return { version, bin, lockSha256: sha256(await readFile(join(directory, 'pnpm-lock.yaml'))) }
}

async function checkedInput(path: string) {
  const info = await lstat(path)
  assert(info.isFile() && !info.isSymbolicLink(), 'Upgrade archives must be ordinary files')
  return readFile(path)
}

async function main() {
  const input = parseUpgradeOptions(process.argv.slice(2))
  const [original, candidate] = await Promise.all([
    checkedInput(input.fromArchive),
    checkedInput(input.archive),
  ])
  const oldFiles = verifyUpgradeArchive(
    original,
    basename(input.fromArchive),
    input.digest,
    'published',
  )
  const newFiles = verifyUpgradeArchive(
    candidate,
    basename(input.archive),
    input.digest,
    'candidate',
  )
  const producer = await checkProducerIdentity(input.archive, input.digest)
  const cache = join(project, '.cache')
  await mkdir(cache, { recursive: true, mode: 0o700 })
  await requireRealDirectory(cache)
  const reportParent = join(cache, 'plugin-upgrade')
  await mkdir(reportParent, { recursive: true, mode: 0o700 })
  const evidence = await privateDirectory(reportParent, 'run-')
  const root = await privateDirectory(await realpath(tmpdir()), 'dsh-upgrade-')
  try {
    let previous: Runtime | undefined
    const outcomes: UpgradeResult[] = []
    for (const version of upgradeTargets) {
      let runtime: Runtime | undefined
      let phase: Phase = 'published runtime preparation'
      const started = Date.now()
      try {
        previous ??= await prepareRuntime(root, evidence, baselineDsh)
        phase = 'target runtime preparation'
        runtime = await prepareRuntime(root, evidence, version)
        phase = 'published installation and enrollment'
        const installed = await exerciseUpgrade(
          previous,
          runtime,
          input,
          oldFiles,
          newFiles,
          (current) => {
            phase = current
          },
        )
        outcomes.push({
          to: runtime,
          durationMs: Date.now() - started,
          outcome: 'passed',
          phase,
          installed,
        })
        console.info(`Upgrade ${baselineDsh} → ${version} passed`)
      } catch (error) {
        outcomes.push({
          to: runtime ?? { version },
          durationMs: Date.now() - started,
          outcome: 'failed',
          phase,
        })
        // Reasons from assertions are useful locally. Keep file paths and values out of the report.
        const safeMessage =
          error instanceof assert.AssertionError && /^[A-Za-z0-9 ,/.-]+$/u.test(error.message)
            ? ` (${error.message})`
            : ''
        throw new Error(`Upgrade ${baselineDsh} → ${version} failed during ${phase}${safeMessage}`)
      } finally {
        const checked = await checkProducerIdentity(input.archive, input.digest)
        assert.equal(
          checked.sha256,
          producer.sha256,
          'Producer changed while verifying the upgrade',
        )
        assert.equal(
          sha256(await checkedInput(input.fromArchive)),
          publishedDigest,
          'Published upgrade input changed',
        )
        await writeFile(
          join(evidence, 'report.json'),
          JSON.stringify(
            upgradeReport(input.digest, producer.sha256, previous, outcomes),
            null,
            2,
          ) + '\n',
          { mode: 0o600 },
        )
        console.info(`Upgrade evidence: ${relative(project, join(evidence, 'report.json'))}`)
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    const message = error instanceof Error ? error.message : ''
    const safe = message.split('\n', 1)[0]
    console.error(
      safe && /^[A-Za-z0-9 ,.:/()→-]+$/u.test(safe) && !safe.includes(' /')
        ? safe
        : 'Upgrade verification failed. Check the argument, archive identities and exact runtimes.',
    )
    process.exitCode = 1
  })
