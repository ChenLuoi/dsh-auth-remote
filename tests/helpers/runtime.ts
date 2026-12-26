import { chromium, expect, type Locator, type Page } from '@playwright/test'
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { dshTestTarget } from '../../scripts/dsh-test-targets.mjs'
import {
  archive,
  dshVersion,
  isolatedDshEnv,
  packageName,
  project,
  providerTestVersions,
  selectedTestDsh,
} from '../../scripts/runtime.mjs'

export { archive, isolatedDshEnv, packageName, project }
export const dsh = selectedTestDsh()

export function directoryPickerDialog(page: Page) {
  const name =
    dshTestTarget(dshVersion).directory === 'factory-editor' ? '选择文件夹' : '选择工作区目录'
  return page.getByRole('dialog', { name, exact: true })
}

export function nativeWebLoginUrl(output: string): URL | undefined {
  const url = /(?:^|\n)dsh web: (https?:\/\/[^\s]+)\r?\n/u.exec(output)?.[1]
  return url ? new URL(url) : undefined
}

export async function openDshModelAdvanced(settings: Locator): Promise<void> {
  const updated = providerTestVersions.includes(dshVersion)
  const edit = settings.getByRole('button', { name: /编辑/u })
  const advanced = updated
    ? settings.getByRole('button', { name: '高级设置', exact: true })
    : settings.getByText('自定义设置', { exact: true })
  // Some releases are already editing an unconfigured provider when Models opens.
  await edit.or(advanced).first().waitFor()
  if (!(await advanced.isVisible())) await edit.click()
  if ((await advanced.getAttribute('aria-expanded')) !== 'true') await advanced.click()
}

// Shared pnpm hardlinks change ctime when another profile installs the same
// archive. DSH watches ctime for HMR, so test profiles need independent copies.
process.env.pnpm_config_package_import_method = 'copy'

/** Configure the native route before boot without supplying a model credential. */
export async function localModelEndpoint(respond?: RequestListener) {
  const requests: { method: string; path: string }[] = []
  const server = createServer((request, response) => {
    requests.push({ method: request.method ?? '', path: request.url ?? '' })
    if (respond) return respond(request, response)
    response.writeHead(500, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: 'UI-only fixture must not invoke a model' }))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const baseURL = `http://127.0.0.1:${address.port}/anthropic`
  return {
    baseURL,
    patch: ['- id: llm-deepseek', '  config:', `    baseURL: ${baseURL}`],
    requests,
    async close() {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      if (!respond)
        assert.deepEqual(requests, [], 'UI-only native LLM route received unexpected requests')
    },
  }
}

export function launchBrowser(args: string[] = []) {
  const executablePath = process.env.DSH_TEST_BROWSER?.trim()
  const env = { ...process.env }
  // Browser proxy environment can override local hostname mappings even with --no-proxy-server.
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
  ])
    delete env[key]
  return chromium.launch({
    headless: true,
    args,
    env,
    ...(executablePath ? { executablePath } : {}),
  })
}

/** Capture the settled layout after responsive sidebars finish painting. */
export async function waitForAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    )
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) =>
          Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)),
        )
        .map((animation) => animation.finished.catch(() => {})),
    )
    await new Promise<void>((done) => requestAnimationFrame(() => done()))
  })
}

const previewNoticeName = /^(?:内测声明|预览版说明|Preview Notice)$/u
const signInNoticeName = /^(?:开始使用|Get started|登录 DeepSeek 账号|Sign in to DeepSeek)$/u

async function onboardingWrite(
  page: Page,
  endpoint: string,
  action: () => Promise<void>,
  field?: string,
) {
  if (!providerTestVersions.includes(dshVersion)) return action()
  let status: number | undefined
  try {
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) => {
          const request = response.request()
          return (
            new URL(response.url()).pathname === endpoint &&
            request.method() === 'POST' &&
            (field === undefined || request.postData()?.includes(field) === true)
          )
        },
        { timeout: 5000 },
      ),
      action(),
    ])
    status = response.status()
    assert.equal(status, 200)
    assert.equal((await response.json()).result.ok, true)
  } catch {
    // Record only fixture state and the fixed endpoint. Request bodies can contain credentials.
    throw new Error(
      `DSH ${dshVersion} onboarding write did not settle at ${endpoint} (HTTP=${status ?? 'none'}, preview=${await page.getByRole('dialog', { name: previewNoticeName }).isVisible()}, signIn=${await page.getByRole('dialog', { name: signInNoticeName }).isVisible()})`,
    )
  }
}

async function acknowledgePreview(page: Page, notice: Locator) {
  await onboardingWrite(
    page,
    '/api/settings/mutate',
    () => notice.getByRole('button', { name: /^(?:继续|Continue)$/u }).click({ timeout: 2000 }),
    'welcomeNoticeVersion',
  )
  await notice.waitFor({ state: 'hidden', timeout: 5000 })
}

export async function completeDshOnboarding(page: Page) {
  const notice = page.getByRole('dialog', { name: previewNoticeName })
  await notice.waitFor()
  await acknowledgePreview(page, notice)
  return completeApiKeyPrompt(page, 5000)
}

export async function completeApiKeyPrompt(page: Page, waitMs = 0): Promise<boolean> {
  const continueButton = page.getByRole('button', { name: '保存并继续' })
  const apiKeyChoice = page
    .getByRole('dialog', { name: '登录 DeepSeek 账号', exact: true })
    .getByRole('button', { name: '使用 API Key', exact: true })
  if (waitMs) {
    await continueButton
      .or(apiKeyChoice)
      .waitFor({ state: 'visible', timeout: waitMs })
      .catch(() => {})
  }
  if (await apiKeyChoice.isVisible()) {
    await apiKeyChoice.click()
    await continueButton.waitFor({ state: 'visible' })
  }
  if (!(await continueButton.isVisible())) return false
  await page.getByRole('textbox', { name: 'API 密钥' }).fill('browser-test-key')
  await onboardingWrite(page, '/api/credentials/set', () => continueButton.click())
  await page.getByText('添加一个 API Key 开始使用').waitFor({ state: 'hidden' })
  return true
}

/** Theme clicks paint optimistically; wait for the durable host write before leaving General. */
export async function selectDshTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const option = page.getByRole('button', {
    name: theme === 'light' ? '浅色' : '深色',
    exact: true,
  })
  if ((await option.getAttribute('aria-pressed')) !== 'true') {
    const mutation = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/settings/mutate' &&
        response.request().postData()?.includes('ui-theme') === true,
    )
    await option.click()
    const response = await mutation
    expect(response.status()).toBe(200)
    expect((await response.json()).result.ok).toBe(true)
  }
  await expect(option).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(() => page.locator('body').evaluate((node) => node.hasAttribute('data-ds-dark-theme')))
    .toBe(theme === 'dark')
}

export async function clickThroughDshPrompts(
  page: Page,
  target: Locator,
  reopen?: () => Promise<void>,
): Promise<void> {
  const notice = page.getByRole('dialog', { name: previewNoticeName })
  // Onboarding can mount after the frame or briefly reload it after saving.
  // Recheck the known prompts between short clicks instead of spending the
  // entire action timeout blocked behind a late modal.
  for (let attempt = 0; attempt < 6; attempt++) {
    if (await notice.isVisible()) {
      await acknowledgePreview(page, notice)
      await completeApiKeyPrompt(page, 5000)
    }
    await completeApiKeyPrompt(page)
    const signIn = page.getByRole('dialog', { name: signInNoticeName })
    if (await signIn.isVisible()) {
      // A native onboarding portal can remain behind an already opened Settings
      // panel. Prefer the actual target when it accepts interaction on top.
      if (await target.isVisible()) {
        try {
          await target.click({ timeout: 1000 })
          return
        } catch {
          /* The prompt is in front; dismiss it below. */
        }
      }
      try {
        await signIn.getByRole('button', { name: /^(?:关闭|Close)$/u }).click({ timeout: 2000 })
      } catch (error) {
        if (attempt === 5) throw error
        continue
      }
    }
    try {
      // Saving the first API key can reload older hosts and close Settings.
      if (reopen && !(await target.isVisible())) await reopen()
      await target.click({ timeout: 2000 })
      return
    } catch {
      if (attempt === 5)
        throw new Error(
          `DSH ${dshVersion} prompt interaction failed (preview=${await notice.isVisible()}, signIn=${await signIn.isVisible()}, target=${await target.isVisible()})`,
        )
    }
  }
}

/** Open native Settings through the account menu, preserving first-run retries. */
export async function openDshSettings(page: Page, locale: 'zh' | 'en' = 'zh'): Promise<void> {
  const name = locale === 'zh' ? '设置' : 'Settings'
  const dialog = page.getByRole('dialog', { name, exact: true })
  const accountMenu = page.getByRole('button', {
    name: locale === 'zh' ? '账号菜单' : 'Account menu',
    exact: true,
  })
  for (let attempt = 0; attempt < 6; attempt++) {
    if (await dialog.isVisible()) return
    await clickThroughDshPrompts(page, accountMenu)
    const item = page.getByRole('menuitem', { name, exact: true })
    await clickThroughDshPrompts(page, item, async () => {
      if (!(await item.isVisible())) await accountMenu.click()
    })
    try {
      // Native onboarding can settle after the click succeeds.
      // Confirm the destination, then handle any late native prompt and reopen.
      await dialog.waitFor({ timeout: 2000 })
      return
    } catch {
      if (attempt === 5)
        throw new Error(
          `DSH ${dshVersion} Settings did not open (locale=${locale}, menu=${await accountMenu.isVisible()}, preview=${await page.getByRole('dialog', { name: previewNoticeName }).isVisible()})`,
        )
    }
  }
}

export async function setDshLocale(page: Page, preference: string): Promise<void> {
  const result = await page.evaluate(async (preference) => {
    const described = await (
      await fetch('/api/settings/describe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: 'locale-read-' + Date.now(),
          method: 'settings/describe',
          payload: { args: {} },
        }),
      })
    ).json()
    const locale = described.result.value.namespaces.find((entry: any) => entry.ns === 'locale')
    return (
      await fetch('/api/settings/mutate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: 'locale-write-' + Date.now(),
          method: 'settings/mutate',
          payload: {
            args: {
              ns: 'locale',
              ops: [{ op: 'set', path: ['preference'], value: preference }],
              expectedRevision: locale.revision,
            },
          },
        }),
      })
    ).json()
  }, preference)
  assert.equal(result.result.ok, true)
}
