import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { dshTestTarget } from '../../scripts/dsh-test-targets.mjs'
import { expect } from '@playwright/test'
import { dshVersion, providerTestVersions } from '../../scripts/runtime.mjs'
import { localLiveShareRelay } from '../helpers/liveshare-relay.js'
import { nativeHttp, nativeRpc } from '../helpers/native-http.js'
import { packedAdmin, packedCommand, packedProfile } from '../helpers/packed-runtime.js'
import { launchBrowser } from '../helpers/runtime.js'

if (
  [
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
    'liveshare: native viewer carrier and index retain non-owner transport and administrator client is inert',
    { timeout: 90_000 },
    async () => {
      const f = await packedProfile({ requireTotp: false, port: 0 })
      let server: ReturnType<typeof packedCommand> | undefined
      let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
      try {
        await packedAdmin(f.home, 'init', [
          ['Username: ', 'alice'],
          ['Password: ', 'isolated viewer password'],
          ['Enter password again: ', 'isolated viewer password'],
        ])
        const fixture = join(f.profile, 'liveshare-viewer.mjs')
        await copyFile(new URL('../fixtures/liveshare-viewer.mjs', import.meta.url), fixture)
        const patch = join(f.profile, 'cordis.patch.yml')
        await writeFile(
          patch,
          (await readFile(patch, 'utf8')) +
            `- insert:\n    - id: liveshare-viewer-fixture\n      name: ${fixture}\n      inject: [webServer, connection, profileContext]\n`,
        )
        server = packedCommand(f.home, ['web', '--no-open', '--port', '0'], f.cwd)
        const active = server
        let origin = ''
        await expect
          .poll(
            async () => {
              if (active.child.exitCode !== null) throw new Error(active.output().stderr)
              origin = /http:\/\/127\.0\.0\.1:[0-9]+/u.exec(active.output().stdout)?.[0] ?? ''
              return origin
                ? fetch(origin + '/auth-remote/ready')
                    .then((r) => r.status)
                    .catch(() => 0)
                : 0
            },
            { timeout: 30_000 },
          )
          .toBe(200)
        browser = await launchBrowser()
        const context = await browser.newContext()
        const login = await context.request.post(origin + '/auth-remote/login', {
          headers: { origin },
          data: { username: 'alice', password: 'isolated viewer password' },
        })
        assert.equal(login.status(), 200, await login.text())
        const page = await context.newPage()
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(error.message))
        // Observe the real module factory/apply without changing its dependencies or behavior.
        await page.addInitScript({
          path: new URL('../fixtures/liveshare-client-observer.js', import.meta.url).pathname,
        })
        const authRequests: string[] = []
        page.on('request', (req) => {
          if (new URL(req.url()).pathname.startsWith('/auth-remote/')) authRequests.push(req.url())
        })
        const documentResponse = await page.goto(origin + '/liveshare-fixture')
        assert.equal(documentResponse?.status(), 200, active.output().stderr)
        try {
          await expect
            .poll(() => page.evaluate(() => Boolean((window as any).__authRemoteExports)))
            .toBe(true)
        } catch (error) {
          console.error(
            'Viewer boot facts:',
            await page.evaluate(() => {
              const w = window as any
              return {
                baseline: w.__DSH_REMOTE_ACCESS__,
                transport: Object.keys(w.__DSH_TRANSPORT__ ?? {}),
                loader: Object.keys(w.__ModuleLoader__ ?? {}),
                text: document.body.innerText.slice(0, 1500),
                scripts: Array.from(document.scripts).map((script) => script.src),
                mode: w.__ModuleLoader__?.mode,
              }
            }),
          )
          console.error('Host errors:', active.output().stderr)
          throw error
        }
        const facts = await page.evaluate(() => {
          const w = window as any
          const before = w.__viewerTransportBefore
          return {
            same: before === w.__DSH_TRANSPORT__,
            fetch: before?.fetch === w.__DSH_TRANSPORT__?.fetch,
            stream: before?.openStream === w.__DSH_TRANSPORT__?.openStream,
            hasFetch: typeof before?.fetch,
            hasStream: typeof before?.openStream,
            ownsHost: w.__DSH_TRANSPORT__?.ownsHost,
            manual: w.__DSH_AUTH_REMOTE_MANUAL_ACCOUNT_LOGIN__,
            delegation: w.__DSH_AUTH_REMOTE_DELEGATION__,
            directory: w.__DSH_DIRECTORY_PICKER_BACKEND__,
            accountService: Boolean(w.__authRemoteContext?.get('accountSignIn')),
            baseline: w.__DSH_REMOTE_ACCESS__,
            applies: w.__authRemoteApplies ?? 0,
          }
        })
        assert.ok(facts.applies >= 1, 'native Loader did not activate the real client entry')
        assert.equal(facts.same, true)
        assert.equal(facts.fetch, true)
        assert.equal(facts.stream, true)
        assert.equal(facts.hasFetch, 'function')
        assert.equal(facts.hasStream, 'function')
        assert.notEqual(facts.ownsHost, true)
        assert.equal(facts.manual, undefined)
        assert.equal(facts.delegation, undefined)
        assert.equal(facts.directory, undefined)
        assert.equal(facts.accountService, false)
        assert.equal(facts.baseline.owner, false)
        // Explicit calls also prove the full entry exits before touching any Context API.
        await page.evaluate(() => {
          const w = window as any
          const remembered = localStorage.getItem('dsh-auth-remote-lang')
          const sentinel = new Proxy(
            {},
            {
              get() {
                throw new Error('non-owner touched administrator Context')
              },
            },
          )
          for (const baseline of [
            { type: 'baseline', owner: false, grants: [] },
            null,
            {},
            { type: 'baseline', owner: 'true' },
          ]) {
            w.__DSH_REMOTE_ACCESS__ = baseline
            w.__authRemoteExports.apply(sentinel)
          }
          if (localStorage.getItem('dsh-auth-remote-lang') !== remembered) {
            throw new Error('non-owner changed language memory')
          }
        })
        assert.equal(await page.locator('style[data-plugin="dsh-auth-remote"]').count(), 0)
        await page.waitForTimeout(1200)
        assert.deepEqual(authRequests, [])
        assert.deepEqual(pageErrors, [])
        assert.equal(new URL(page.url()).pathname, '/liveshare-fixture')
      } finally {
        await browser?.close()
        await server?.stop()
        await f.cleanup()
      }
    },
  )

if (dshTestTarget(dshVersion).relayUpload)
  test(
    'liveshare: native viewer uploads files and images through session-scoped relay chunks',
    { timeout: 90000 },
    async () => {
      const relay = await localLiveShareRelay()
      let profile: Awaited<ReturnType<typeof packedProfile>> | undefined
      let server: ReturnType<typeof packedCommand> | undefined
      let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
      try {
        const f = await packedProfile({ requireTotp: false, port: 0 })
        profile = f
        const password = 'isolated liveshare upload password'
        await packedAdmin(f.home, 'init', [
          ['Username: ', 'owner'],
          ['Password: ', password],
          ['Enter password again: ', password],
        ])
        const fixture = join(f.profile, 'liveshare-viewer.mjs')
        const state = join(f.profile, 'fixture-liveshare-state.json')
        const credential = join(f.profile, 'fixture-liveshare-credential.json')
        await copyFile(new URL('../fixtures/liveshare-viewer.mjs', import.meta.url), fixture)
        await writeFile(state, JSON.stringify({ relayUrl: relay.origin, shares: [] }), {
          mode: 0o600,
        })
        await writeFile(
          credential,
          JSON.stringify({
            relay: relay.origin,
            credential: relay.credential,
            subjectId: 'owner',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
          }),
          { mode: 0o600 },
        )
        await appendFile(
          join(f.profile, 'cordis.patch.yml'),
          `- insert:\n    - id: liveshare-share-host\n      name: '@deepseek-ai/dsh-experimental-liveshare'\n      config:\n        ownerStateFile: ${JSON.stringify(state)}\n        ownerCredentialFile: ${JSON.stringify(credential)}\n    - id: liveshare-viewer-fixture\n      name: ${JSON.stringify(fixture)}\n      inject: [webServer, connection, profileContext]\n`,
        )
        const active = packedCommand(f.home, ['web', '--no-open', '--port', '0'], f.cwd)
        server = active
        let origin = ''
        await expect
          .poll(
            async () => {
              if (active.child.exitCode !== null) throw new Error(active.output().stderr)
              origin = /http:\/\/127\.0\.0\.1:[0-9]+/u.exec(active.output().stdout)?.[0] ?? ''
              return origin
                ? nativeHttp(origin, '/auth-remote/ready').then(
                    ({ status }) => status,
                    () => 0,
                  )
                : 0
            },
            { timeout: 30000 },
          )
          .toBe(200)
        const login = await nativeHttp(origin, '/auth-remote/login', {
          method: 'POST',
          body: JSON.stringify({ username: 'owner', password }),
        })
        assert.equal(login.status, 200)
        const cookie = login.headers['set-cookie']?.[0]?.split(';', 1)[0]
        assert(cookie)
        const call = async (endpoint: string, request: Record<string, unknown>) => {
          const response = await nativeRpc(origin, endpoint, { request }, { cookie })
          assert.equal(response.status, 200, endpoint)
          const { result } = JSON.parse(response.body)
          assert.equal(result.ok, true, `${endpoint}: ${JSON.stringify(result.error)}`)
          return result.value
        }
        const makeSession = async (folder: string): Promise<string> => {
          const path = join(f.home, folder)
          await mkdir(path)
          const { workspace } = await call('workspace/create', { path })
          return (await call('session/create', { workspaceId: workspace.workspaceId })).sessionId
        }
        const shared = await makeSession('shared-session')
        const privateSession = await makeSession('private-session')
        const { shareId } = await call('liveshareShares/create', {
          sessionId: shared,
          sessionMode: 'view',
          accessMode: 'open',
        })
        await expect.poll(() => relay.registered.has(shareId)).toBe(true)
        const script = await nativeHttp(
          origin,
          `/plugins/liveshare-fixture/carrier?${new URLSearchParams({ shareId, sessionId: shared })}`,
          { cookie },
        )
        assert.equal(script.status, 200)
        browser = await launchBrowser(['--no-proxy-server'])
        const context = await browser.newContext({ locale: 'en-US' })
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === relay.origin ? route.continue() : route.abort(),
        )
        const page = await context.newPage()
        await page.addInitScript({
          path: new URL('../fixtures/liveshare-client-observer.js', import.meta.url).pathname,
        })
        const viewerUrl = relay.publish(shareId, script.body)
        assert.equal((await page.goto(viewerUrl))?.status(), 200)
        await page.waitForFunction(() => Boolean((window as any).__authRemoteApplies))
        assert.deepEqual(
          await page.evaluate(() => {
            const w = window as any
            const slots = w.__authRemoteContext?.get('slots')
            return {
              viewer: w.__DSH_REMOTE_ACCESS__.owner === false,
              transport: w.__DSH_TRANSPORT__ === w.__viewerTransportBefore,
              upload: typeof w.__DSH_FILE_UPLOAD__.fetch,
              directory: w.__DSH_DIRECTORY_PICKER_BACKEND__,
              delegation: w.__DSH_AUTH_REMOTE_DELEGATION__,
              security:
                slots
                  ?.entries('settings.section')
                  .some((entry: any) => entry.options.id === 'security') ?? false,
            }
          }),
          {
            viewer: true,
            transport: true,
            upload: 'function',
            directory: undefined,
            delegation: undefined,
            security: false,
          },
        )
        await expect(
          page.getByRole('button', {
            name: /^(?:Security (?:and|&) sign.in|Devices|Add folder)$/iu,
          }),
        ).toHaveCount(0)
        assert.equal(await page.locator('style[data-plugin="dsh-auth-remote"]').count(), 0)

        const route = (sessionId: string, name: string, mediaType?: string) =>
          `/api/session/uploadFileBinary?${new URLSearchParams({ sessionId, name, ...(mediaType ? { mediaType } : {}) })}`
        const upload = (path: string, bytes: Buffer) =>
          page.evaluate(
            async ({ path, bytes }) => {
              const carrier = (window as any).__DSH_FILE_UPLOAD__
              const response = await carrier.fetch(path, {
                method: 'POST',
                body: new Blob([new Uint8Array(bytes)]),
              })
              return response.json()
            },
            { path, bytes: Array.from(bytes) },
          )
        const action = (row: (typeof relay.uploads)[number]) => row.request.path?.split('/').at(-1)
        const actions = (start: number) => relay.uploads.slice(start).map(action)
        const verifyCompleted = (start: number, bytes: Buffer) => {
          const rows = relay.uploads.slice(start)
          const offsets = Array.from(
            { length: Math.ceil(bytes.length / 32) },
            (_, index) => index * 32,
          )
          assert.deepEqual(actions(start), [
            'uploadOpen',
            ...offsets.map(() => 'uploadChunk'),
            'uploadComplete',
          ])
          const chunks = rows.slice(1, -1)
          assert.deepEqual(
            chunks.map(({ request }) => request.body.payload.offset),
            offsets,
          )
          assert.deepEqual(
            Buffer.concat(
              chunks.map(({ request }) => Buffer.from(request.body.payload.data, 'base64')),
            ),
            bytes,
          )
          assert(rows.every(({ answer }) => answer?.status === 200 && answer.body.result.ok))
        }
        const file = Buffer.from(
          'separate consecutive chunks are delivered to the shared Session only\n'.repeat(2),
        )
        const image = Buffer.from(
          await page.evaluate(() => {
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 32
            const brush = canvas.getContext('2d')!
            brush.fillStyle = '#375ca5'
            brush.fillRect(0, 0, 32, 32)
            return canvas.toDataURL('image/png').split(',')[1]!
          }),
          'base64',
        )
        let start = relay.uploads.length
        const uploaded = await upload(route(shared, 'shared.txt'), file)
        assert.equal(uploaded.ok, true, JSON.stringify(uploaded.error))
        assert(uploaded.value.receiptId && uploaded.value.file.attachmentId)
        assert.equal(uploaded.value.file.bytes, file.length)
        assert.equal(uploaded.value.file.name, 'shared.txt')
        verifyCompleted(start, file)
        start = relay.uploads.length
        const uploadedImage = await upload(route(shared, 'shared.png', 'image/png'), image)
        assert.equal(uploadedImage.ok, true, JSON.stringify(uploadedImage.error))
        assert(uploadedImage.value.receiptId && uploadedImage.value.image.attachmentId)
        assert.equal(uploadedImage.value.image.mediaType, 'image/png')
        assert.equal(uploadedImage.value.image.width, 32)
        verifyCompleted(start, image)
        for (const mediaType of [undefined, 'image/png']) {
          start = relay.uploads.length
          const denied = await upload(
            route(privateSession, 'unshared', mediaType),
            mediaType ? image : file,
          )
          assert.equal(denied.ok, false)
          assert.equal(denied.error.code, 'liveshare/read-only')
          assert.deepEqual(actions(start), ['uploadOpen'])
        }

        const relayCall = async (path: string, payload: unknown) => {
          const response = await context.request.post(relay.origin + '/__share/rpc', {
            data: {
              op: 'call',
              path,
              body: {
                type: 'client-request',
                rpcId: randomUUID(),
                method: path.slice('/api/'.length),
                payload,
              },
            },
          })
          return { status: response.status(), body: await response.json() }
        }
        const direct = route(shared, 'direct.txt')
        assert.equal(
          (
            await nativeHttp(origin, direct, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: file,
            })
          ).status,
          401,
        )
        const viaViewer = await relayCall(direct, {})
        assert([403, 404].includes(viaViewer.status))
        assert.equal(viaViewer.body.error, 'owner-route-not-shared')

        for (const stop of ['abort', 'revoke'] as const) {
          start = relay.uploads.length
          await page.evaluate(
            (path) => {
              const w = window as any
              const controller = new AbortController()
              let input: ReadableStreamDefaultController<Uint8Array>
              const body = new ReadableStream<Uint8Array>({
                start(stream) {
                  input = stream
                  input.enqueue(new Uint8Array(32).fill(1))
                },
              })
              const done = w.__DSH_FILE_UPLOAD__
                .fetch(path, { method: 'POST', body, signal: controller.signal })
                .then(
                  (response: Response) => response.json(),
                  (error: Error) => ({ error: error.message }),
                )
              w.__uploadCheck = { done, controller, input: input! }
            },
            route(shared, `${stop}.txt`),
          )
          await expect
            .poll(() => relay.uploads[start + 1]?.answer?.body.result?.value?.offset)
            .toBe(32)
          const id = relay.uploads[start]?.answer?.body.result.value.uploadId
          assert(id)
          if (stop === 'revoke') relay.setReaderAccess(false)
          const interrupted = await page.evaluate(async (stop) => {
            const check = (window as any).__uploadCheck
            if (stop === 'abort') check.controller.abort()
            else {
              check.input.enqueue(new Uint8Array(32).fill(2))
              check.input.close()
            }
            return check.done
          }, stop)
          assert.equal(typeof interrupted.error, 'string')
          if (stop === 'revoke') {
            const chunk = relay.uploads[start + 2]
            assert.equal(action(chunk), 'uploadChunk')
            assert.equal(chunk.answer?.status, 403)
            assert.equal(chunk.answer?.body.error, 'viewer-not-authorized')
          }
          await expect
            .poll(() =>
              relay.uploads
                .slice(start)
                .some((row) => action(row) === 'uploadAbort' && row.answer !== undefined),
            )
            .toBe(true)
          assert(!actions(start).includes('uploadComplete'))
          if (stop === 'revoke') relay.setReaderAccess(true)
          const discarded = await relayCall('/api/liveshareViewer/uploadComplete', { uploadId: id })
          assert.equal(discarded.status, 200)
          assert.equal(discarded.body.result.error.code, 'liveshare/upload-invalid')
        }
        assert.deepEqual(f.model.requests, [])
      } finally {
        try {
          try {
            await browser?.close()
          } finally {
            await server?.stop()
          }
        } finally {
          try {
            await relay.close()
          } finally {
            await profile?.cleanup()
          }
        }
      }
    },
  )
