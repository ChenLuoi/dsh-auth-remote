import type { Context } from '@deepseek-ai/cordis'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { ACCOUNT_LOGIN_CAPABILITY, supportsManualAccountLogin } from '../../shared/account-login.js'
import { DELEGATION_CAPABILITY } from '../../shared/delegation.js'
import { connectionProtocol } from './compatibility.js'

/**
 * A fully authenticated administrator may use the Host settings surface from
 * the public origin. Install the fact before the index boots Connection and
 * Remote; neither service can be repaired after its constructor caches it.
 */
export function installAuthenticatedHostCapability(ctx: Context, version?: string): void {
  const protocol = connectionProtocol(version)
  ctx.on(
    'webserver/index-inject',
    (table: IndexInjection[], peer?: { principal: { kind: string } }) => {
      if (peer !== undefined && peer?.principal?.kind !== 'owner') return
      if (protocol === 'provider' && peer === undefined) return
      table.push({ kind: 'global', name: '__DSH_TRANSPORT__', value: { ownsHost: true } })
      if (protocol === 'provider')
        table.push({ kind: 'global', name: DELEGATION_CAPABILITY, value: true })
      if (version && supportsManualAccountLogin(version))
        table.push({ kind: 'global', name: ACCOUNT_LOGIN_CAPABILITY, value: true })
    },
  )
}
