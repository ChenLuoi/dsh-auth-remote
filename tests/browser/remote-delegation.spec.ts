import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect, type Page } from '@playwright/test'
import { dshVersion, providerTestVersions } from '../../scripts/runtime.mjs'
import { dshTestTarget } from '../../scripts/dsh-test-targets.mjs'
import { requestAdmin } from '../../src/cli/ipc-client.js'
import { TOTP_PERIOD_MS, totpCode } from '../../src/auth/totp.js'
import { dictionaries, formatMessage, type Locale } from '../../src/shared/i18n.js'
import { DEVICE_LOGOUT_PATH } from '../../src/shared/device-management.js'
import type { AuthState } from '../../src/storage/state.js'
import {
  checkBrowserDelegation,
  nativeRemote,
  post,
  primaryLogin,
} from '../fixtures/remote-alpha2/browser-delegation-check.mjs'
import {
  checkDeviceLifecycle,
  checkPackedSessions,
} from '../fixtures/remote-alpha2/packed-session-check.js'
import { nativeCertPath, nativeHttp, nativeKeyPath } from '../helpers/native-http.js'
import { packedCommand, packedProfile } from '../helpers/packed-runtime.js'
import {
  launchBrowser,
  openDshSettings,
  project,
  selectDshTheme,
  setDshLocale,
} from '../helpers/runtime.js'

const nativeDelegation = providerTestVersions.includes(dshVersion)

if (nativeDelegation) {
  test(
    'device lifecycle keeps native recognition, revocation and legacy session boundaries',
    {
      timeout: 180_000,
    },
    async () => {
      let phase = 'preparing the exact installed runtime'
      try {
        await checkDeviceLifecycle((step) => {
          phase = step
        })
      } catch (error) {
        const location =
          error instanceof Error &&
          error.stack?.match(
            /(?:packed-session-check\.ts|browser-delegation-check\.mjs):\d+:\d+/u,
          )?.[0]
        throw new Error(`${phase} failed (${location || 'unknown location'})`)
      }
    },
  )
  test(
    'device management UI uses the native directory and protects device sign-out',
    { timeout: 150_000 },
    async () => {
      const reservation = createServer().listen(0, '127.0.0.1')
      await once(reservation, 'listening')
      const bound = reservation.address()
      assert(bound && typeof bound !== 'string')
      const { port } = bound
      await new Promise<void>((resolve) => reservation.close(() => resolve()))
      const origin = `https://native.test:${port}`
      const address = `https://127.0.0.1:${port}`
      const profile = await packedProfile({ publicUrl: origin, port, requireTotp: false })
      const review = join(project, '.cache', 'ui-review', dshVersion, 'device-management')
      let host: ReturnType<typeof packedCommand> | undefined
      let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
      let phase = 'starting the installed Hub over HTTPS'
      try {
        const start = async () => {
          host = packedCommand(
            profile.home,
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
            profile.cwd,
          )
          await expect
            .poll(
              () =>
                nativeHttp(address, '/auth-remote/ready', {
                  host: new URL(origin).host,
                  origin,
                  servername: 'localhost',
                }).then(
                  (response) => response.status,
                  () => 0,
                ),
              { timeout: 25_000 },
            )
            .toBe(200)
        }
        await start()
        const password = randomBytes(24).toString('base64url')
        await requestAdmin(join(profile.profile, 'auth-remote/admin.sock'), {
          version: 1,
          command: 'init',
          username: 'owner',
          password,
        })
        browser = await launchBrowser([
          '--no-proxy-server',
          '--host-resolver-rules=MAP native.test 127.0.0.1',
        ])
        const open = async (url = origin, blockRecognition = false) => {
          const context = await browser!.newContext({ locale: 'en-US', ignoreHTTPSErrors: true })
          await context.route('**/*', (route) =>
            new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
          )
          const page = await context.newPage()
          if (blockRecognition) {
            await page.addInitScript(() => {
              const open = IDBFactory.prototype.open
              IDBFactory.prototype.open = function (name, version) {
                if (
                  name === 'dsh.device-hub' &&
                  sessionStorage.getItem('allow-device-recognition') !== 'true'
                )
                  throw new DOMException('Storage unavailable')
                return open.call(this, name, version)
              }
            })
          }
          await page.addInitScript({
            path: new URL('../fixtures/liveshare-client-observer.js', import.meta.url).pathname,
          })
          await page.goto(url, { waitUntil: 'commit' })
          return page
        }
        phase = 'migrating a password session without registering it for device management'
        const legacy = await open()
        await primaryLogin(legacy, password)
        await host!.stop()
        const stateFile = join(profile.profile, 'auth-remote/auth-state.json')
        const state: AuthState = JSON.parse(await readFile(stateFile, 'utf8'))
        const sessions = Object.fromEntries(
          Object.entries(state.sessions).map(([key, { device: _device, ...session }]) => [
            key,
            session,
          ]),
        )
        const legacyBytes = JSON.stringify({ ...state, schemaVersion: 2, sessions }) + '\n'
        await writeFile(stateFile, legacyBytes)
        await start()
        assert.equal(
          (await readFile(join(profile.profile, 'auth-remote/auth-state.v2.json'), 'utf8')) ===
            legacyBytes,
          true,
        )
        await legacy.goto(origin, { waitUntil: 'commit' })
        const owner = await open()
        await primaryLogin(owner, password)
        const invite = async (code?: string, blockRecognition = false) => {
          const response = await post(owner, 'delegation', {
            requestId: randomUUID(),
            days: 3,
            ...(code ? { code } : {}),
          })
          assert.equal(
            response.status,
            200,
            `Device invitation failed with status ${response.status}`,
          )
          return open(response.value.result.url, blockRecognition)
        }
        const devices = (page: Page) => page.locator('[data-auth-remote-device-management]')
        const confirm = async (label: string) => {
          const manager = devices(owner)
          await expect(manager).toHaveCount(1)
          const action = manager.getByRole('list').getByRole('button')
          await expect(action).toHaveCount(1)
          const targetName = await action.evaluate((button) => {
            const identity = button.closest('li')?.getAttribute('aria-labelledby')
            return identity && document.getElementById(identity)?.textContent
          })
          assert(targetName)
          await action.click()
          const dialog = owner
            .getByRole('dialog')
            .filter({
              has: owner.getByRole('button', { name: label, exact: true }),
            })
            .last()
          await dialog.getByRole('button', { name: label, exact: true }).click()
          return targetName
        }
        const factorDialog = owner.locator('dialog.auth-remote-operation-dialog[open]')
        const locale = async (language: Locale) => {
          await setDshLocale(owner, language)
          await expect
            .poll(() =>
              owner.evaluate(
                () => (window as any).__authRemoteContext?.locale.getSnapshot().active,
              ),
            )
            .toBe(language)
        }
        const result = () =>
          owner.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === DEVICE_LOGOUT_PATH &&
              response.request().method() === 'POST',
          )

        phase = 'checking the native directory and delegated permissions'
        const visitor = await invite(undefined, true)
        await nativeRemote(owner)
        await nativeRemote(visitor)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(2)
        await expect(devices(owner).getByText('Online', { exact: true })).toHaveCount(2)
        await expect(devices(owner).getByRole('list').getByRole('button')).toBeDisabled()
        await visitor.evaluate(() => sessionStorage.setItem('allow-device-recognition', 'true'))
        await visitor.reload({ waitUntil: 'commit' })
        await nativeRemote(visitor)
        await expect(devices(owner).getByRole('list').getByRole('button')).toBeEnabled()
        await nativeRemote(legacy)
        await expect(
          devices(legacy).getByText(dictionaries.en.deviceManagementUnregistered),
        ).toBeVisible()
        await expect(devices(legacy).getByRole('listitem')).toHaveCount(2)
        await expect(devices(legacy).getByRole('list').getByRole('button')).toHaveCount(0)
        await legacy.context().close()
        await expect(devices(owner).getByRole('listitem')).toHaveCount(2)
        await expect(devices(owner).getByText('Online', { exact: true })).toHaveCount(2)
        await expect(devices(owner).getByRole('listitem').first()).toContainText(
          /Linux|Chromium|Chrome/u,
        )
        await expect(devices(visitor).getByRole('listitem')).toHaveCount(1)
        await expect(devices(visitor).getByRole('list').getByRole('button')).toHaveCount(0)
        await expect(visitor.getByRole('button', { name: 'Create QR code' })).toHaveCount(0)
        await expect(visitor.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0)
        const disconnected = visitor.context()
        await visitor.close()
        await expect(devices(owner).getByText('Offline', { exact: true })).toBeVisible()
        const unbound = result()
        await confirm('Sign out')
        assert.equal((await unbound).status(), 200)
        await expect(factorDialog).toHaveCount(0)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(1)
        await disconnected.close()

        phase = 'binding TOTP and recognizing the replacement device'
        const binding = await post(owner, 'totp/start', { password })
        assert.equal(binding.status, 200)
        const enrolled = await post(owner, 'totp/confirm', {
          challenge: binding.value.challenge,
          code: totpCode(binding.value.secret, Math.floor(Date.now() / TOTP_PERIOD_MS)),
        })
        assert.equal(enrolled.status, 200)
        const backups: string[] = enrolled.value.backupCodes
        await owner.goto(origin, { waitUntil: 'commit' })
        await primaryLogin(owner, password, backups[0])
        const target = await invite(backups[1])
        await nativeRemote(owner)
        await nativeRemote(target)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(2)

        const labels: Record<Locale, string> = {
          en: 'Sign out',
          zh: '退出登录',
          ja: 'ログアウト',
          es: 'Cerrar sesión',
          fr: 'Déconnecter',
          de: 'Abmelden',
          ru: 'Выйти',
          pt: 'Sair',
        }
        await mkdir(review, { recursive: true })
        for (const theme of ['light', 'dark'] as const) {
          phase = `preparing the native ${theme} theme`
          await locale('zh')
          await owner.getByRole('button', { name: '通用设置', exact: true }).click()
          await selectDshTheme(owner, theme)
          await owner.getByRole('button', { name: '远程连接', exact: true }).click()
          for (const language of Object.keys(dictionaries) as Locale[]) {
            phase = `checking ${language} ${theme} confirmation and keyboard focus`
            const text = dictionaries[language]
            await locale(language)
            await owner.setViewportSize({ width: 390, height: 812 })
            const name = await confirm(labels[language])
            const code = factorDialog.getByLabel(text.settingsCurrentCode, { exact: true })
            await expect(code).toBeFocused()
            await expect(factorDialog.getByRole('heading')).toHaveText(
              formatMessage(language, 'deviceLogoutVerify', { name }),
            )
            assert.equal(
              await factorDialog.evaluate(
                (dialog) =>
                  dialog.scrollWidth <= dialog.clientWidth &&
                  dialog.getBoundingClientRect().width < innerWidth,
              ),
              true,
            )
            await owner.keyboard.press('Tab')
            await expect(
              factorDialog.getByRole('button', { name: text.settingsCancel }),
            ).toBeFocused()
            await factorDialog.screenshot({ path: join(review, `${language}-${theme}-390.png`) })
            await owner.keyboard.press('Escape')
            await expect(factorDialog).toHaveCount(0)
            await expect(devices(owner).getByRole('listitem')).toHaveCount(2)
            await owner.setViewportSize({ width: 1280, height: 900 })
          }
        }

        phase = 'restarting the installed client contribution with a confirmation open'
        await locale('en')
        await confirm(labels.en)
        await expect(factorDialog).toBeVisible()
        await owner.evaluate(() => (window as any).__authRemoteContext.fiber.restart())
        await expect(factorDialog).toHaveCount(0)
        await expect(devices(owner)).toHaveCount(1)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(2)

        phase = 'withdrawing the native Hub while Settings and confirmation are open'
        await confirm(labels.en)
        await expect(factorDialog).toBeVisible()
        const patch = join(profile.profile, 'cordis.patch.yml')
        const enabled = await readFile(patch, 'utf8')
        await writeFile(patch, enabled + '- id: device-hub\n  disabled: true\n')
        await expect
          .poll(() =>
            owner.evaluate(async () => {
              const response = await fetch('/auth-remote/me')
              return response.ok && (await response.json()).deviceManagement === undefined
            }),
          )
          .toBe(true)
        await expect(factorDialog).toHaveCount(0)
        await expect(devices(owner)).toHaveCount(0)
        await expect(
          owner.getByRole('button', { name: /^(?:Create QR code|Regenerate)$/u }),
        ).toBeVisible()
        await owner
          .getByRole('button', { name: dictionaries.en.settingsSectionLabel, exact: true })
          .click()
        await expect(
          owner.getByRole('heading', { name: dictionaries.en.settingsTitle, exact: true }),
        ).toBeVisible()
        phase = 'restoring the native Hub with the same browser sessions'
        await writeFile(patch, enabled)
        await owner.getByRole('button', { name: 'Remote connection', exact: true }).click()
        const restored = async () =>
          owner.evaluate(async () => {
            const response = await fetch('/auth-remote/me')
            const access = response.ok && (await response.json()).deviceManagement
            const slots = (window as any).__authRemoteContext?.get('slots')
            return {
              active: !!access,
              canLogout: access?.canLogout === true,
              entries: slots?.entriesOfSlot('settings.remoteConnection.extensions').length ?? 0,
              rows: document.querySelectorAll('[data-auth-remote-device-management] li').length,
            }
          })
        try {
          await expect.poll(restored, { timeout: 15_000 }).toMatchObject({ active: true, rows: 2 })
        } catch (error) {
          console.error('Hub reactivation facts', await restored())
          throw error
        }

        phase = 'checking the protected request and same-request retry'
        await confirm(labels.en)
        const code = factorDialog.getByLabel(dictionaries.en.settingsCurrentCode, { exact: true })
        await code.fill('invalid verification code')
        const rejected = result()
        await factorDialog
          .getByRole('button', { name: dictionaries.en.deviceLogoutConfirm })
          .click()
        assert.equal((await rejected).status(), 401)
        await expect(factorDialog.getByRole('alert')).toContainText(
          dictionaries.en.settingsErrorInvalidFactor,
        )
        let consumedRequest: string | undefined
        await owner.route(
          '**' + DEVICE_LOGOUT_PATH,
          async (route) => {
            const request = route.request()
            consumedRequest = request.postDataJSON().requestId
            const headers = await request.allHeaders()
            const completed = await nativeHttp(address, DEVICE_LOGOUT_PATH, {
              host: new URL(origin).host,
              origin,
              servername: 'localhost',
              method: 'POST',
              cookie: headers.cookie,
              body: request.postData()!,
            })
            assert.equal(completed.status, 200)
            await route.abort('failed')
          },
          { times: 1 },
        )
        await code.fill(backups[2]!)
        const retry = factorDialog.getByRole('button', { name: dictionaries.en.settingsRetry })
        await retry.click()
        await expect(factorDialog.getByRole('alert')).toContainText(dictionaries.en.errorNetwork)
        const me = '**/auth-remote/me'
        const interruptPoll = (route: import('@playwright/test').Route) => route.abort('failed')
        await owner.route(me, interruptPoll)
        await expect(retry).toBeDisabled({ timeout: 10_000 })
        await expect(code).toBeDisabled()
        await owner.unroute(me, interruptPoll)
        await expect(retry).toBeEnabled({ timeout: 10_000 })
        const replay = result()
        await retry.click()
        const confirmed = await replay
        assert.equal(confirmed.status(), 200)
        assert.equal(confirmed.request().postDataJSON().requestId === consumedRequest, true)
        await expect(factorDialog).toHaveCount(0)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(1)
        await target.waitForURL((url) => url.pathname === '/auth-remote/login')

        phase = 'closing an open confirmation when the password session ends'
        const remaining = await invite(backups[3])
        await nativeRemote(remaining)
        await expect(devices(owner).getByRole('listitem')).toHaveCount(2)
        await confirm(labels.en)
        await expect(factorDialog).toBeVisible()
        const expired = owner.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === '/auth-remote/me' && response.status() === 401,
        )
        assert.equal((await post(owner, 'logout', {})).status, 200)
        await expired
        await expect(factorDialog).toHaveCount(0, { timeout: 15_000 })
        await owner.waitForURL((url) => url.pathname === '/auth-remote/login')
        assert.equal(
          await remaining.evaluate(async () => (await fetch('/auth-remote/me')).status),
          200,
        )
      } catch (error) {
        const location =
          error instanceof Error && error.stack?.match(/remote-delegation\.spec\.ts:\d+:\d+/u)?.[0]
        throw new Error(`${phase} failed (${location || 'unknown location'})`)
      } finally {
        await browser?.close()
        await host?.stop()
        await profile.cleanup()
      }
    },
  )
  test(
    'delegated sessions preserve native HTTPS admission and expire both transports',
    { timeout: 90000 },
    () => checkPackedSessions(false),
  )
  test(
    'delegated sessions preserve absolute deadlines across proxy, policy reload and restart',
    { timeout: 120000 },
    () => checkPackedSessions(true),
  )
}

const authorizationFlows = nativeDelegation
  ? ([
      ['qr', 'native QR authorization issues a session in a separate browser'],
      ['pairing', 'native pairing authorization issues a session in a separate browser'],
    ] as const)
  : ([
      [
        'password',
        'legacy remote login keeps password access and hides native device authorization',
      ],
    ] as const)

for (const [method, title] of authorizationFlows)
  test(title, { timeout: 120_000 }, async () => {
    const reservation = createServer().listen(0, '127.0.0.1')
    await once(reservation, 'listening')
    const bound = reservation.address()
    assert(bound && typeof bound !== 'string')
    const { port } = bound
    await new Promise<void>((resolve) => reservation.close(() => resolve()))
    const address = `http://127.0.0.1:${port}`
    const base = nativeDelegation ? `http://dsh-packed-remote.test:${port}` : address
    const password = randomBytes(24).toString('base64url')
    const f = await packedProfile({ publicUrl: base, port, requireTotp: false })
    let host: ReturnType<typeof packedCommand> | undefined
    let phase = 'installing the exact runtime'
    try {
      if (nativeDelegation) {
        const installed = await readdir(join(f.profile, 'node_modules/.pnpm'))
        assert(
          installed.every(
            (entry) =>
              !/^@deepseek-ai\+(?:cordis|dsh-client-connection|dsh-host-webserver|schemastery)@/u.test(
                entry,
              ),
          ),
        )
        const observer = join(f.profile, 'packed-peer-observer.mjs')
        await copyFile(
          new URL('../fixtures/remote-alpha2/packed-peer-observer.mjs', import.meta.url),
          observer,
        )
        await appendFile(
          join(f.profile, 'cordis.patch.yml'),
          '- id: remote-connection\n  config:\n    ticketLifetimeMs: 14000\n    pairing:\n      requestTtlMs: 12000\n      pollIntervalMs: 800\n      requestIntervalMs: 1\n' +
            `- insert:\n    - id: packed-peer-observer\n      name: ${observer}\n      inject: [webServer, profileContext]\n`,
        )
      }
      phase = 'waiting for the installed production listener'
      host = packedCommand(f.home, ['web', '--no-open', '--port', String(port)], f.cwd)
      await expect
        .poll(
          async () => {
            if (host!.child.exitCode !== null) return -1
            return nativeHttp(address, '/auth-remote/ready')
              .then((response) => response.status)
              .catch(() => 0)
          },
          { timeout: 25000 },
        )
        .toBe(200)
      const admin = join(f.profile, 'auth-remote/admin.sock')
      if (nativeDelegation) {
        phase = 'resolving installed peer identities inside the Loader'
        const facts = join(f.profile, 'packed-peer-facts.json')
        await expect.poll(() => readFile(facts, 'utf8').then(Boolean, () => false)).toBe(true)
        const resolved = JSON.parse(await readFile(facts, 'utf8'))
        const { sdk } = dshTestTarget(dshVersion)
        for (const [name, version] of Object.entries({
          '@deepseek-ai/dsh-client-connection': dshVersion,
          '@deepseek-ai/dsh-host-webserver': dshVersion,
          '@deepseek-ai/cordis': sdk.cordis,
          '@deepseek-ai/schemastery': sdk.schemastery,
        })) {
          const manifest = resolved[name]
          assert.equal(manifest.name, name)
          assert.equal(manifest.version, version, name)
          assert.equal(manifest.pluginPath, manifest.hostPath, name)
          assert.equal(manifest.nlink, 1, name)
          assert.equal(
            manifest.sha256,
            createHash('sha256')
              .update(await readFile(manifest.hostPath))
              .digest('hex'),
            name,
          )
        }
        await checkBrowserDelegation(
          base,
          admin,
          password,
          (step: string) => {
            phase = step
          },
          method,
        )
      } else {
        phase = 'legacy password login and Settings'
        await requestAdmin(admin, { version: 1, command: 'init', username: 'owner', password })
        const browser = await launchBrowser()
        try {
          const page = await browser.newPage({ locale: 'zh-CN' })
          await page.goto(base)
          await expect(page.locator('#login-form')).toBeVisible()
          await expect(page.locator('#login-method')).toHaveCount(0)
          await expect(page.locator('dsh-device-pairing')).toHaveCount(0)
          await page.locator('#username').fill('owner')
          await page.locator('#password').fill(password)
          await page.locator('#login-form button[type=submit]').click()
          await page.locator('#skip-binding').click()
          await page.waitForURL((url) => url.pathname === '/')
          await openDshSettings(page)
          await expect(
            page.getByRole('button', { name: /^(?:Remote connection|远程连接)$/iu }),
          ).toHaveCount(0)
        } finally {
          await browser.close()
        }
      }
    } catch (error) {
      const location =
        error instanceof Error &&
        error.stack?.match(
          /(?:remote-delegation\.spec\.ts|browser-delegation-check\.mjs):\d+:\d+/u,
        )?.[0]
      throw new Error(`${phase} failed (${location || 'unknown location'})`)
    } finally {
      try {
        await host?.stop()
      } finally {
        await f.cleanup()
      }
    }
  })
