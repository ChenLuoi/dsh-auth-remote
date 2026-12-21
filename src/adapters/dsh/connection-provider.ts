import { symbols } from '@deepseek-ai/cordis'
import type {
  ConnectionTrustRequest,
  HostConnectionHandle,
} from '@deepseek-ai/dsh-client-connection'
import { sessionHash } from '../../auth/sessions.js'
import type { AuthService } from '../../auth/service.js'
import type { AuthConnections, SessionPeer } from '../../http/connections.js'
import type { SessionRecord } from '../../storage/state.js'
import { sessionTokenFromCookie } from '../../http/routes.js'
import { AUTH_COOKIE } from '../../shared/auth-contract.js'

interface ProviderRequest extends ConnectionTrustRequest {
  readonly signal?: AbortSignal | undefined
  readonly socket?: { readonly destroyed: boolean } | undefined
}

type Admission = { peer: SessionPeer } | { rejection: 401 | 403 | 503 }

interface NativeAuthentication {
  register(provider: {
    authenticate(request: ProviderRequest): SessionPeer | undefined
  }): () => Promise<void>
  authenticate(request: ProviderRequest): Admission
}

/** Verify the provider registry and Peer factory before opening admission. */
export function connectionAuthentication(connection: HostConnectionHandle): NativeAuthentication {
  const service: unknown = Reflect.get(connection, 'authentication')
  if (
    !service ||
    typeof service !== 'object' ||
    typeof Reflect.get(service, 'register') !== 'function' ||
    typeof Reflect.get(service, 'authenticate') !== 'function'
  ) {
    throw new Error('auth-remote: Connection lacks the authentication provider registry')
  }
  if (typeof connection.createPeer !== 'function')
    throw new Error('auth-remote: Connection lacks createPeer')
  return service as NativeAuthentication
}

/** Use the public registry while excluding the Remote service's earlier shared Peer. */
export function installConnectionProvider(
  connection: HostConnectionHandle,
  auth: AuthService,
  connections: AuthConnections,
  bindDevice?: (session: SessionRecord, peer: SessionPeer) => void,
): () => void {
  const service = connectionAuthentication(connection)
  const original: unknown = Reflect.get(service, symbols.original)
  if (!original || typeof original !== 'object' || Object.hasOwn(original, 'authenticate')) {
    throw new Error('auth-remote: cannot isolate native authentication providers')
  }
  const authenticate = Reflect.get(original, 'authenticate') as NativeAuthentication['authenticate']
  if (
    typeof authenticate !== 'function' ||
    authenticate.length !== 1 ||
    !Object.isExtensible(original)
  ) {
    throw new Error('auth-remote: incompatible Connection provider dispatch')
  }
  const tokenFor = ({ headers }: ProviderRequest) =>
    sessionTokenFromCookie(headers instanceof Headers ? headers.get('cookie') : headers.cookie)
  const remove = service.register({
    authenticate(request) {
      const token = tokenFor(request)
      const session = token ? auth.session(token) : null
      if (!token || !session) return undefined
      const peer = connections.peer(sessionHash(token), session, () =>
        connection.createPeer({ principal: { kind: 'owner' } }),
      )
      bindDevice?.(session, peer)
      return peer
    },
  })
  if (typeof remove !== 'function')
    throw new Error('auth-remote: Connection provider registration lacks a disposer')
  Object.defineProperty(original, 'authenticate', {
    configurable: true,
    value(this: NativeAuthentication, request: ProviderRequest): Admission {
      const token = tokenFor(request)
      if (!token) return { rejection: 401 }
      const cookie = `${AUTH_COOKIE}=${token}`
      const headers =
        request.headers instanceof Headers
          ? new Headers(request.headers)
          : { ...request.headers, cookie }
      if (headers instanceof Headers) headers.set('cookie', cookie)
      const admission = authenticate.call(this, { ...request, headers })
      if ('rejection' in admission) return admission
      return connections.ownsPeer(admission.peer) ? admission : { rejection: 401 }
    },
  })
  return () => {
    Reflect.deleteProperty(original, 'authenticate')
    // Registration also belongs to the Connection dependency effect.
    void remove().catch(() => {})
  }
}
