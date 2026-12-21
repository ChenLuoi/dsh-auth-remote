import type { Context } from '@deepseek-ai/cordis'
import { accountOverview, goToLogin, isUnauthorized, type AccountStatus } from './api.js'

type SessionSnapshot =
  | { state: 'unknown'; account?: AccountStatus | undefined }
  | { state: 'authenticated'; account: AccountStatus }
  | { state: 'lost'; account?: undefined }

export interface SessionMonitor {
  getSnapshot(): SessionSnapshot
  subscribe(listener: () => void): () => void
}

/** Keep the official page from remaining open after this browser session expires or is revoked. */
export function monitorSession(ctx: Context): SessionMonitor {
  let snapshot: SessionSnapshot = { state: 'unknown' }
  const listeners = new Set<() => void>()
  const publish = (value: SessionSnapshot) => {
    if (value.state === snapshot.state && value.account === snapshot.account) return
    snapshot = value
    for (const listener of listeners) listener()
  }
  ctx.effect(() => {
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const verify = () => {
      if (pending) return
      const request = new AbortController()
      pending = request
      void accountOverview(request.signal)
        .then(
          (me) => {
            if (request.signal.aborted) return
            clearTimeout(timer)
            const remaining = me.expiresAt - Date.now()
            if (remaining <= 0) {
              publish({ state: 'lost' })
              goToLogin()
              return
            }
            publish({ state: 'authenticated', account: me })
            timer = setTimeout(verify, Math.min(remaining + 20, 24 * 60 * 60 * 1000))
          },
          (error: unknown) => {
            if (request.signal.aborted) return
            if (isUnauthorized(error) || (snapshot.account?.expiresAt ?? Infinity) <= Date.now()) {
              publish({ state: 'lost' })
              goToLogin()
            } else {
              unknown()
            }
          },
        )
        .finally(() => {
          if (pending === request) pending = undefined
        })
    }
    const unknown = () => {
      if (snapshot.state !== 'lost') publish({ state: 'unknown', account: snapshot.account })
    }
    verify()
    const poll = setInterval(verify, 5000)
    const off = ctx.on('connection/reset', () => {
      pending?.abort()
      pending = undefined
      unknown()
      verify()
    })
    return () => {
      pending?.abort()
      clearTimeout(timer)
      clearInterval(poll)
      off()
      publish({ state: 'lost' })
    }
  }, 'auth-remote.session-monitor')
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
