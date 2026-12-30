import type { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import RemoteConnection from '@deepseek-ai/dsh-client-remote-connection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { AuthRemoteWebServer } from '../../src/index.js'

export async function mountProviderServices(ctx: Context, server: AuthRemoteWebServer) {
  ctx.provide('webApp', { getAdvertisedUrl: () => server.publicUrl } as never)
  await ctx.use(TypertRegistry)
  await ctx.use(RemoteAccess)
  await ctx.use(Gateway)
  await ctx.use(RemoteConnection, { logoutRealm: 'auth-remote-integration' })
  await ctx.fiber.await()
}
