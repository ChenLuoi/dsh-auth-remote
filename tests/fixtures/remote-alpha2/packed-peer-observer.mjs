import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export const inject = ['webServer', 'profileContext']

export function apply(ctx) {
  const { dir, installAnchor } = ctx.profileContext
  const fromPlugin = createRequire(join(dir, 'node_modules/dsh-auth-remote/dist/index.js'))
  const fromHost = createRequire(installAnchor)
  const facts = Object.fromEntries(
    [
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-client-connection',
      '@deepseek-ai/dsh-host-webserver',
      '@deepseek-ai/schemastery',
    ].map((name) => {
      const manifest = `${name}/package.json`
      const plugin = realpathSync(fromPlugin.resolve(manifest))
      const host = realpathSync(fromHost.resolve(manifest))
      const bytes = readFileSync(host)
      const identity = JSON.parse(bytes)
      return [
        name,
        {
          pluginPath: plugin,
          hostPath: host,
          name: identity.name,
          version: identity.version,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          nlink: lstatSync(host).nlink,
        },
      ]
    }),
  )
  writeFileSync(join(dir, 'packed-peer-facts.json'), JSON.stringify(facts), { mode: 0o600 })
}
