import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFile, copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect, type Locator, type Page } from '@playwright/test'
import { dshVersion, providerTestVersions } from '../../scripts/runtime.mjs'
import { AuthService } from '../../src/auth/service.js'
import { AuthStateStore } from '../../src/storage/store.js'
import { AUTH_COOKIE } from '../../src/shared/auth-contract.js'
import { packedCommand, packedProfile } from '../helpers/packed-runtime.js'
import { nativeCertificate, nativeKeyPath } from '../helpers/native-http.js'
import { startForwarder, type Forwarder } from '../helpers/proxy.js'
import { completeApiKeyPrompt, launchBrowser, openDshSettings } from '../helpers/runtime.js'

async function workspaceDirectory(page: Page, launcher: Locator) {
  const dialog = page.getByRole('dialog', { name: '选择工作区目录', exact: true })
  const add = page.getByText('添加工作区…', { exact: true })
  await launcher.click({ timeout: 10_000 })
  await dialog.or(add).first().waitFor({ timeout: 10_000 })
  if (await add.isVisible()) await add.click()
  await expect(dialog).toHaveCount(1)
  await expect(dialog).toBeVisible()
  return dialog
}

async function availablePort() {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>((resolve) => listener.close(() => resolve()))
  return address.port
}

const directoryDeployments: Array<[deployment: 'remote' | 'desktop' | 'proxy', name: string]> = [
  ['remote', 'workspace directory opens the native browse surface and creates a session'],
]
if (dshVersion === '0.3.0-rc.4')
  directoryDeployments.push(
    ['desktop', 'workspace directory stays in the browser on desktop loopback'],
    ['proxy', 'workspace directory stays in the browser behind a TLS proxy'],
  )

for (const [deployment, name] of directoryDeployments)
  test(name, { timeout: 120_000 }, async () => {
    const port = await availablePort()
    const publicPort = deployment === 'proxy' ? await availablePort() : port
    const hostname = deployment === 'desktop' ? '127.0.0.1' : 'workspace-directory.test'
    const origin = `${deployment === 'proxy' ? 'https' : 'http'}://${hostname}:${publicPort}`
    const f = await packedProfile({ publicUrl: origin, requireTotp: false })
    let server: ReturnType<typeof packedCommand> | undefined
    let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
    let proxy: Forwarder | undefined
    try {
      await mkdir(join(f.home, 'directory-fixture'))
      const env: NodeJS.ProcessEnv = {}
      const chooserInvoked = join(f.home, 'system-chooser-invoked')
      if (deployment === 'desktop') {
        const bin = join(f.home, 'bin')
        await mkdir(bin)
        await writeFile(
          join(bin, 'zenity'),
          '#!/bin/sh\ntouch "$HOME/system-chooser-invoked"\nexit 1\n',
          { mode: 0o700 },
        )
        env.DISPLAY = ':77'
        env.PATH = `${bin}:${process.env.PATH}`
      }
      const store = await AuthStateStore.open(f.profile)
      const auth = new AuthService(store, { requireTotp: false, sessionHours: 168 })
      const password = 'isolated workspace directory password'
      try {
        await auth.initialize('alice', password)
      } finally {
        auth.dispose()
        await store.close()
      }
      server = packedCommand(f.home, ['web', '--no-open', '--port', String(port)], f.cwd, env)
      await expect
        .poll(
          async () => {
            if (server!.child.exitCode !== null) throw new Error(server!.output().stderr)
            return fetch(`http://127.0.0.1:${port}/auth-remote/ready`, {
              headers: { host: new URL(origin).host },
            }).then(
              (response) => response.status,
              () => 0,
            )
          },
          { timeout: 30_000 },
        )
        .toBe(200)
      if (deployment === 'proxy') {
        proxy = await startForwarder({
          listenPort: publicPort,
          upstreamPort: port,
          tls: {
            key: await readFile(nativeKeyPath),
            cert: nativeCertificate,
          },
        })
      }
      browser = await launchBrowser([
        '--no-proxy-server',
        '--host-resolver-rules=MAP workspace-directory.test 127.0.0.1',
      ])
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1440, height: 1000 },
        ignoreHTTPSErrors: deployment === 'proxy',
      })
      const page = await context.newPage()
      await page.addInitScript({
        path: new URL('../fixtures/liveshare-client-observer.js', import.meta.url).pathname,
      })
      await page.goto(origin)
      await page.locator('#username').fill('alice')
      await page.locator('#password').fill(password)
      await page.locator('#login-form button[type=submit]').click()
      await page.locator('#skip-binding').click()
      await openDshSettings(page)
      const settings = page.getByRole('dialog', { name: '设置', exact: true })
      await settings.getByRole('button', { name: '关闭', exact: true }).click()
      await expect(settings).toBeHidden()

      const sidebar = page.getByRole('button', { name: '添加工作区', exact: true })
      const cancel = await workspaceDirectory(page, sidebar)
      await expect(cancel.getByText('directory-fixture', { exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(cancel).toBeHidden()

      if (providerTestVersions.includes(dshVersion) && deployment === 'remote') {
        await openDshSettings(page)
        await settings.getByRole('button', { name: '通用设置', exact: true }).click()
        await settings.getByRole('button', { name: '导入', exact: true }).click()
        const importer = page.getByRole('dialog', { name: '导入 DeepSeek 会话', exact: true })
        const importDirectory = await workspaceDirectory(
          page,
          importer.getByRole('button', { name: /^导入到/u }),
        )
        await expect(importDirectory.getByText('directory-fixture', { exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(importDirectory).toBeHidden()
        await importer.getByRole('button', { name: '关闭', exact: true }).click()
        await settings.getByRole('button', { name: '关闭', exact: true }).click()
      }

      const hero = page.getByRole('button', { name: '选择工作区', exact: true })
      const picker = await workspaceDirectory(page, hero)
      await picker.getByRole('button', { name: '新建文件夹', exact: true }).click()
      await page.getByRole('textbox', { name: '文件夹名称', exact: true }).fill('created-workspace')
      await page.getByRole('button', { name: '创建', exact: true }).click()
      await expect
        .poll(() =>
          stat(join(f.home, 'created-workspace')).then(
            (path) => path.isDirectory(),
            () => false,
          ),
        )
        .toBe(true)
      await picker.getByText('created-workspace', { exact: true }).first().click()
      await picker.getByRole('button', { name: '打开', exact: true }).click()
      await expect(picker).toBeHidden()
      await expect(page.locator('[data-conversation-session]')).toHaveAttribute(
        'data-conversation-session',
        /.+/u,
      )

      if (deployment === 'desktop') await assert.rejects(stat(chooserInvoked), { code: 'ENOENT' })
      if (dshVersion === '0.3.0-rc.4' && deployment === 'remote') {
        const snapshot = () =>
          page.evaluate(() => {
            const ctx = (window as any).__authRemoteContext
            const slots = ctx.get('slots')
            return {
              applies: (window as any).__authRemoteApplies,
              browse: slots.snapshot('factory:directory.browser.web').length,
              unified: slots.snapshot('factory:directory.browser').length,
              flows: [
                'conversation.hero.workspace.directoryFlow',
                'sidebar.workspaces.directoryFlow',
                'workspace.picker.directoryFlow',
              ].map((name) => slots.entries(name).length),
            }
          })
        const initial = await snapshot()
        assert.deepEqual(initial, { applies: 1, browse: 1, unified: 1, flows: [1, 1, 1] })
        const client = join(f.profile, 'node_modules/dsh-auth-remote/dist/client.js')
        assert.equal((await stat(client)).nlink, 1)
        const marker = `workspace directory client reload ${randomUUID()}`
        const loaded = page.waitForEvent('console', {
          predicate: (message) => message.text() === marker,
          timeout: 30_000,
        })
        await appendFile(client, '\nconsole.info(' + JSON.stringify(marker) + ');\n')
        await loaded
        await expect.poll(snapshot).toEqual({ ...initial, applies: initial.applies + 1 })
        const reloaded = await workspaceDirectory(page, sidebar)
        await expect(reloaded.getByText('directory-fixture', { exact: true })).toBeVisible()
      }
    } finally {
      await browser?.close()
      await proxy?.close()
      await server?.stop()
      await f.cleanup()
    }
  })

if (
  [
    '0.2.1-rc.3',
    '0.2.1-rc.4',
    '0.2.1-rc.5',
    '0.2.2-alpha.3',
    '0.2.2-rc.1',
    '0.2.2-rc.2',
    '0.2.2-rc.3',
    '0.2.2-rc.4',
    '0.2.2-rc.5',
    ...providerTestVersions,
  ].includes(dshVersion)
)
  test(
    `DSH ${dshVersion} exposes three native More menus, model controls and security behind a revocable remote session`,
    { timeout: 120_000 },
    async () => {
      const probe = createServer().listen(0, '127.0.0.1')
      await once(probe, 'listening')
      const address = probe.address()
      assert(address && typeof address !== 'string')
      const port = address.port
      await new Promise<void>((resolve) => probe.close(() => resolve()))
      const origin = `http://rc-navigation.test:${port}`
      const f = await packedProfile({ publicUrl: origin, requireTotp: false })
      let server: ReturnType<typeof packedCommand> | undefined
      let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
      try {
        await mkdir(join(f.home, 'nav-workspace'))
        const fixture = join(f.profile, 'rc-navigation-state.mjs')
        await copyFile(new URL('../fixtures/rc-navigation-state.mjs', import.meta.url), fixture)
        await appendFile(
          join(f.profile, 'cordis.patch.yml'),
          `- insert:\n    - id: rc-navigation-state\n      name: ${JSON.stringify(fixture)}\n      inject: [webServer, sessions, sessionProjections]\n`,
        )
        const store = await AuthStateStore.open(f.profile)
        const auth = new AuthService(store, { requireTotp: false, sessionHours: 168 })
        let token: string
        try {
          await auth.initialize('alice', 'isolated navigation password')
          const login = await auth.login('alice', 'isolated navigation password')
          assert(login.kind === 'session')
          token = login.token
        } finally {
          auth.dispose()
          await store.close()
        }
        server = packedCommand(f.home, ['web', '--no-open', '--port', String(port)])
        await expect
          .poll(
            async () => {
              if (server!.child.exitCode !== null) throw new Error(server!.output().stderr)
              return fetch(`http://127.0.0.1:${port}/auth-remote/ready`, {
                headers: { host: new URL(origin).host },
              })
                .then((response) => response.status)
                .catch(() => 0)
            },
            { timeout: 30_000 },
          )
          .toBe(200)
        browser = await launchBrowser([
          '--no-proxy-server',
          '--host-resolver-rules=MAP rc-navigation.test 127.0.0.1',
        ])
        const context = await browser.newContext({
          locale: 'zh-CN',
          viewport: { width: 1440, height: 1000 },
        })
        await context.addCookies([{ name: AUTH_COOKIE, value: token!, url: origin }])
        const page = await context.newPage()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(origin)
        await expect(page.locator('[class*="frame"]').first()).toBeVisible()
        assert.equal(
          await page.evaluate(() => (window as any).__DSH_BOOT__?.release?.version),
          dshVersion,
        )
        const notice = page.getByRole('dialog', { name: /^(?:内测声明|预览版说明)$/u })
        await notice.waitFor()
        await notice.getByRole('button', { name: '继续', exact: true }).click()
        await notice.waitFor({ state: 'hidden' })
        assert.equal(await completeApiKeyPrompt(page, 5000), true)

        await openDshSettings(page)
        const settings = page.getByRole('dialog', { name: '设置', exact: true })
        await settings.getByRole('button', { name: '安全与登录', exact: true }).click()
        await expect(
          settings.getByRole('heading', { name: '安全与登录', exact: true }),
        ).toBeVisible()

        await expect(settings.getByRole('switch', { name: '远程 DeepSeek 账号登录' })).toBeEnabled()
        await settings.getByRole('button', { name: '模型', exact: true }).click()
        if (providerTestVersions.includes(dshVersion))
          await expect(
            settings.getByRole('button', { name: '添加模型提供商', exact: true }),
          ).toBeEnabled()
        else await expect(settings.getByText('DeepSeek', { exact: true })).toBeVisible()
        await settings.getByRole('button', { name: '关闭', exact: true }).click()

        // Real native workspace selection creates a blank session without inference.
        const directory = await workspaceDirectory(
          page,
          page.getByRole('button', { name: '选择工作区', exact: true }),
        )
        await directory.getByText('nav-workspace', { exact: true }).click()
        await directory.getByRole('button', { name: '打开', exact: true }).click()
        await directory.waitFor({ state: 'hidden' })
        await expect(
          page.getByRole('textbox', { name: '描述你想要构建的内容, / 调用指令, @ 文件或对话' }),
        ).toBeVisible()

        const sessionId = await page
          .locator('[data-conversation-session]')
          .getAttribute('data-conversation-session')
        assert(sessionId, 'native workspace selection must create a real Session')
        assert.equal(
          await page.evaluate(
            async (sessionId) =>
              (
                await fetch('/plugins/rc-navigation/seed', {
                  method: 'POST',
                  credentials: 'omit',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ sessionId }),
                })
              ).status,
            sessionId,
          ),
          401,
        )
        const seed = await page.evaluate(async (sessionId) => {
          const response = await fetch('/plugins/rc-navigation/seed', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          return { status: response.status, body: await response.json() }
        }, sessionId)
        assert.equal(seed.status, 200)
        assert.deepEqual(seed.body, { seeded: true, sessionId })
        assert.equal(
          await page.evaluate(
            async (sessionId) =>
              (
                await fetch('/plugins/rc-navigation/seed', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ sessionId }),
                })
              ).status,
            sessionId,
          ),
          409,
        )
        await page.reload()
        await expect(page.locator('[data-conversation-session]')).toHaveAttribute(
          'data-conversation-session',
          sessionId,
        )

        async function checkMore(trigger: Locator) {
          await trigger.click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'true')
          const menu = page.getByRole('menu')
          await expect(
            menu.getByRole('menuitem', { name: '浏览更多插件', exact: true }),
          ).toBeVisible()
          await expect(
            menu.getByRole('menuitem', { name: '创建你的插件', exact: true }),
          ).toBeVisible()
          // Inspect entries only: no market request, installation or Creator draft.
          await page.keyboard.press('Escape')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        }
        await checkMore(
          page
            .getByRole('navigation', { name: '全局面板' })
            .getByRole('button', { name: '更多', exact: true }),
        )
        await checkMore(page.getByRole('button', { name: /^更多会话视图(?: · .+)?$/u }))
        const expand = page.getByRole('button', { name: '打开右侧边栏', exact: true })
        if (await expand.isVisible()) await expand.click()
        await checkMore(page.getByRole('button', { name: '更多工具', exact: true }))

        const model = page.getByRole('button', { name: /^(?:选择模型，当前|请选择模型)/u })
        await model.click()
        const selection = page.getByRole('menu', { name: '模型与推理等级', exact: true })
        await expect(selection).toBeVisible()
        await selection.getByRole('menuitem', { name: /^模型/u }).click()
        const choices = page
          .getByRole('group', { name: '模型与推理等级', exact: true })
          .getByRole('menuitemradio')
        await expect(choices.first()).toBeVisible()
        await choices.first().click()
        await expect(model).toHaveAttribute('aria-expanded', 'false')
        assert.deepEqual(f.model.requests, [])

        assert.equal(
          await page.evaluate(
            async () => (await fetch('/auth-remote/logout', { method: 'POST' })).status,
          ),
          200,
        )
        await context.addCookies([{ name: AUTH_COOKIE, value: token!, url: origin }])
        for (const path of ['/auth-remote/me', '/api/settings/describe'])
          assert.equal(await page.evaluate(async (path) => (await fetch(path)).status, path), 401)
        assert.equal(
          await page.evaluate(
            async (sessionId) =>
              (
                await fetch('/plugins/rc-navigation/seed', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ sessionId }),
                })
              ).status,
            sessionId,
          ),
          401,
        )
        await page.reload()
        await expect(page.getByLabel(/^(?:用户名|Username)$/u)).toBeVisible()
        assert.deepEqual(errors, [])
      } finally {
        await browser?.close()
        await server?.stop()
        await f.cleanup()
      }
    },
  )
