/** Read the real native index as a real non-owner Peer; use the shipped carrier verbatim. */
import { createRequire } from 'node:module'

export const inject = ['webServer', 'connection', 'profileContext']

export function apply(ctx) {
  const runtime = createRequire(ctx.profileContext.installAnchor)
  const liveshare = createRequire(
    runtime.resolve('@deepseek-ai/dsh-experimental-liveshare/package.json'),
  )
  const { viewerCarrierScript } = liveshare('@deepseek-ai/dsh-experimental-liveshare-protocol')
  const carrier = (shareId, sessionId, options) =>
    viewerCarrierScript({ basePath: '', shareId, sessionId, readTimeoutMs: 1000, ...options })
  const viewer = ctx.connection.createPeer({
    principal: {
      kind: 'share-viewer',
      shareId: 'local-viewer-fixture',
      actor: { providerId: 'local', tenantId: 'test', subjectId: 'viewer' },
    },
  })
  ctx.on('dispose', () => viewer.dispose())
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: '/liveshare-fixture',
      resource: async () => {
        const index = await ctx.webServer.readResource(new Request('http://x/'), viewer)
        if (index.status !== 200) throw new Error(`Native viewer index failed: ${index.status}`)
        const html = (await index.text()).replace(
          /<head(?:\s[^>]*)?>/i,
          (open) =>
            `${open}<script>${carrier('local-viewer-fixture', 'local-session')}\nwindow.__viewerTransportBefore = window.__DSH_TRANSPORT__;<\/script>`,
        )
        return new Response(html, {
          headers: { 'content-type': 'text/html', 'cache-control': 'no-store' },
        })
      },
    }),
  )
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: '/plugins/liveshare-fixture/carrier',
      handler(req, res) {
        const query = new URL(req.url, 'http://localhost').searchParams
        const shareId = query.get('shareId')
        const sessionId = query.get('sessionId')
        if (req.method !== 'GET' || !shareId || !sessionId) {
          res.writeHead(400).end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/javascript' })
        res.end(carrier(shareId, sessionId, { uploadChunkBytes: 32 }))
      },
    }),
  )
}
