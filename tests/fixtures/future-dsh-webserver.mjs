import { createServer } from 'node:http'
import { Service } from '@deepseek-ai/cordis'

// Synthetic host for dispatch tests. Published SDKs are exercised by the packed suites.
export const isLoopbackHost = (host) => host === '127.0.0.1'
export const isWildcardHost = (host) => host === '0.0.0.0'
export const normalizeBindAddress = (host) => host

export default class SyntheticWebServer extends Service {
  static Config = (input) => input
  routes = new Map()

  constructor(ctx, config) {
    super(ctx, 'webServer')
    this.host = config.host
    this.listener = createServer((req, res) => {
      void this.ctx
        .waterfall(this, 'webserver/request', req, res, async () => {
          const route = this.routes.get(new URL(req.url, 'http://localhost').pathname)
          if (!route) return res.writeHead(404).end()
          if (route.auth === 'anonymous') return route.handler(req, res)
          const result = this.ctx.get('connection').authentication.authenticate(req)
          if ('rejection' in result) return res.writeHead(result.rejection).end()
          await route.handler(req, res, result.peer)
        })
        .catch((error) => {
          this.ctx.logger.error(error)
          res.destroy(error)
        })
    })
  }

  async [Service.init]() {
    await new Promise((resolve, reject) => {
      this.listener.once('error', reject)
      this.listener.listen(0, this.host, resolve)
    })
    this.ctx.effect(() => () => this.listener.close())
  }

  get port() {
    return this.listener.address()?.port
  }

  get protocol() {
    return 'http:'
  }

  register(route) {
    this.routes.set(route.path, route)
    return () => this.routes.delete(route.path)
  }

  registerFallback() {}
  registerUpgrade() {}
  renderIndex() {}
  readResource() {}
}
