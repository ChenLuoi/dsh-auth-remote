import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { testRuntime } from '../../scripts/runtime.mjs'

class RelayClosed extends Error {}

type ViewerRequest = { op: string; path?: string; body?: any }
type OwnerAnswer = { status: number; body: any }

function reply(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}

async function requestBody(request: IncomingMessage): Promise<ViewerRequest> {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    assert(size <= 65536)
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Loopback Relay for the real Alpha gateway worker and viewer carrier. */
export async function localLiveShareRelay() {
  const runtime = createRequire(join(testRuntime, 'package.json'))
  const dsh = createRequire(runtime.resolve('@deepseek-ai/dsh/package.json'))
  const native = createRequire(dsh.resolve('@deepseek-ai/dsh-experimental-liveshare/package.json'))
  const { WebSocketServer } = native('ws')
  const { LIVESHARE_PROTOCOL_VERSION } = native('@deepseek-ai/dsh-experimental-liveshare-protocol')
  const credential = 'local-fixture-payload.local-fixture-signature'
  const actor = { providerId: 'fixture', tenantId: 'local', subjectId: 'reader' }
  const registered = new Map<string, { socket: any; token: string }>()
  const pending = new Map<number, { socket: any; finish(answer: OwnerAnswer | Error): void }>()
  const uploads: { request: ViewerRequest; answer?: OwnerAnswer }[] = []
  const errors: string[] = []
  let sequence = 0
  let origin = ''
  let script = ''
  let shareId = ''
  let closing = false
  let authority = {
    version: 1,
    accessMode: 'open',
    allowedSubjectIds: [] as string[],
    sessionMode: 'view',
    allowsFork: false,
  }

  const forward = (share: string, body: ViewerRequest, signal?: AbortSignal) =>
    new Promise<OwnerAnswer>((resolve, reject) => {
      const gateway = registered.get(share)
      if (gateway?.socket.readyState !== 1) return reject(new RelayClosed('gateway is offline'))
      const id = ++sequence
      const timer = setTimeout(
        () => finish(new Error('timed out waiting for native share response')),
        8000,
      )
      const cancel = () => {
        if (gateway.socket.readyState === 1)
          gateway.socket.send(JSON.stringify({ type: 'share-rpc-cancel', id }))
        finish(new RelayClosed('viewer closed its request'))
      }
      const finish = (answer: OwnerAnswer | Error) => {
        pending.delete(id)
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        if (answer instanceof Error) reject(answer)
        else resolve(answer)
      }
      pending.set(id, { socket: gateway.socket, finish })
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) cancel()
      else gateway.socket.send(JSON.stringify({ type: 'share-rpc', id, actor, body }))
    })

  const server = createServer(async (request, response) => {
    const disconnect = new AbortController()
    const closed = () => disconnect.abort()
    response.once('close', closed)
    try {
      const url = new URL(request.url!, origin)
      const share = url.searchParams.get('shareId') ?? shareId
      if (url.pathname === '/__liveshare/requests') {
        assert.equal(request.method, 'GET')
        assert.equal(request.headers.authorization, `Bearer ${registered.get(share)?.token}`)
        return reply(response, 200, authority)
      }
      if (url.pathname === '/__liveshare/owner-credential') {
        assert.equal(request.method, 'GET')
        return reply(response, 200, { supported: true })
      }
      if (
        url.pathname === '/__liveshare/owner-registration-check' ||
        url.pathname === '/__liveshare/share/claim'
      ) {
        assert.equal(request.headers['x-liveshare-owner-credential'], credential)
        return reply(response, 200, { ok: true, claimed: true })
      }
      if (!share || !registered.has(share))
        return reply(response, 404, { error: 'share-not-found' })
      if (url.pathname === '/__share/rpc' && request.method === 'POST') {
        if (request.headers.cookie !== 'local-viewer=reader')
          return reply(response, 401, { error: 'viewer-unauthorized' })
        const body = await requestBody(request)
        const upload = { request: body, answer: undefined as OwnerAnswer | undefined }
        if (body.path?.startsWith('/api/liveshareViewer/upload')) uploads.push(upload)
        const answer = await forward(share, body, disconnect.signal)
        upload.answer = answer
        return reply(response, answer.status, answer.body)
      }
      if (request.method !== 'GET') return reply(response, 405, { error: 'invalid-method' })
      const path = url.pathname === '/' ? '' : `${url.pathname.slice(1)}${url.search}`
      const answer = await forward(share, { op: 'asset', path }, disconnect.signal)
      if (answer.status !== 200) return reply(response, answer.status, answer.body)
      const bytes = Buffer.from(answer.body.base64, 'base64')
      if (path) {
        response.writeHead(200, { 'content-type': answer.body.contentType }).end(bytes)
        return
      }
      assert(script)
      const html = bytes
        .toString('utf8')
        .replace(
          /<head(?:\s[^>]*)?>/iu,
          (head) =>
            `${head}<script>${script}\nwindow.__viewerTransportBefore = window.__DSH_TRANSPORT__;</script>`,
        )
      assert(html.includes('window.__viewerTransportBefore ='))
      response
        .writeHead(200, {
          'content-type': answer.body.contentType,
          'set-cookie': 'local-viewer=reader; SameSite=Lax; HttpOnly',
        })
        .end(html)
    } catch (error) {
      if (!closing && !(error instanceof RelayClosed)) errors.push(String(error))
      if (!response.destroyed && !response.headersSent)
        reply(response, 502, { error: 'relay-failed' })
    } finally {
      response.off('close', closed)
    }
  })

  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url!, origin)
    if (url.pathname === '/api/remote.mux') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      return
    }
    try {
      assert.equal(url.pathname, '/__tunnel_gateway__')
      assert.equal(request.headers['x-liveshare-owner-credential'], credential)
      assert.equal(url.searchParams.get('protocolVersion'), String(LIVESHARE_PROTOCOL_VERSION))
      const key = url.searchParams.get('shareId')
      const token = request.headers.authorization?.replace(/^Bearer /u, '')
      assert(key && token)
      sockets.handleUpgrade(request, socket, head, (ws: any) => {
        registered.set(key, { socket: ws, token })
        ws.on('message', (data: Buffer) => {
          const frame = JSON.parse(data.toString())
          const held = pending.get(frame.id)
          if (frame.type === 'share-rpc-res' && held?.socket === ws) held.finish(frame)
        })
        ws.on('close', () => {
          if (registered.get(key)?.socket === ws) registered.delete(key)
          for (const item of pending.values())
            if (item.socket === ws) item.finish(new RelayClosed('gateway disconnected'))
        })
      })
    } catch (error) {
      errors.push(String(error))
      socket.destroy()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    credential,
    uploads,
    registered,
    publish(share: string, carrier: string) {
      shareId = share
      script = carrier
      return `${origin}/?shareId=${encodeURIComponent(share)}`
    },
    setReaderAccess(admitted: boolean) {
      authority = {
        ...authority,
        version: authority.version + 1,
        accessMode: admitted ? 'open' : 'selected',
      }
    },
    async close() {
      closing = true
      for (const waiter of pending.values()) waiter.finish(new RelayClosed('relay closed'))
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      assert.deepEqual(errors, [], 'unexpected local Relay errors')
    },
  }
}
