import type { Context } from '@deepseek-ai/cordis'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import semver from 'semver'
import { ACCOUNT_LOGIN_CAPABILITY, supportsManualAccountLogin } from '../../shared/account-login.js'
import { DELEGATION_CAPABILITY } from '../../shared/delegation.js'
import { DIRECTORY_PICKER_BACKEND } from '../../shared/directory-picker.js'
import { connectionProtocol } from './compatibility.js'

/**
 * A fully authenticated administrator may use the Host settings surface from
 * the public origin. Install the fact before the index boots Connection and
 * Remote; neither service can be repaired after its constructor caches it.
 */
export function installAuthenticatedHostCapability(ctx: Context, version?: string): void {
  const protocol = connectionProtocol(version)
  const hasDirectoryFactory =
    version !== undefined && protocol === 'provider' && semver.gte(version, '0.2.3-alpha.4')
  ctx.on(
    'webserver/index-inject',
    (table: IndexInjection[], peer?: { principal: { kind: string } }) => {
      if (peer !== undefined && peer?.principal?.kind !== 'owner') return
      if (protocol === 'provider' && peer === undefined) return
      table.push({ kind: 'global', name: '__DSH_TRANSPORT__', value: { ownsHost: true } })
      if (protocol === 'provider')
        table.push({ kind: 'global', name: DELEGATION_CAPABILITY, value: true })
      if (hasDirectoryFactory) {
        const picker = ctx.get('directoryPicker') as { capability?(): { kind: string } } | undefined
        if (picker?.capability?.()?.kind === 'browse')
          table.push({ kind: 'global', name: DIRECTORY_PICKER_BACKEND, value: { kind: 'browse' } })
      }
      if (version && supportsManualAccountLogin(version))
        table.push({ kind: 'global', name: ACCOUNT_LOGIN_CAPABILITY, value: true })
    },
  )
}
