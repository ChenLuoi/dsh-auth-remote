import type { Context } from '@deepseek-ai/cordis'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import RemoteConnection from '@deepseek-ai/dsh-client-remote-connection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { AuthRemoteWebServer } from '../../src/index.js'

export async function mountProviderServices(ctx: Context, server: AuthRemoteWebServer) {
  ctx.provide('webApp', { getAdvertisedUrl: () => server.publicUrl } as never)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  await ctx.plugin(RemoteConnection, { logoutRealm: 'auth-remote-integration' })
  await ctx.fiber.await()
}
