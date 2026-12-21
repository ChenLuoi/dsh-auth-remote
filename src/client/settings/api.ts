import type { AuthErrorResponse, MeResponse } from '../../shared/auth-contract.js'
import type { MessageKey } from '../../shared/i18n.js'
import { LoginNavigation, type LoginReason } from './navigation.js'

const loginNavigation = new LoginNavigation((reason) => location.assign(loginLocation(reason)))

export interface SettingsMessage {
  key: MessageKey
  params?: Record<string, string | number>
}

export class SettingsFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super(code)
  }
}

export function loginLocation(reason = 'expired'): string {
  const current = new URL(location.href)
  current.searchParams.delete('token')
  const target = new URL('/auth-remote/login', location.origin)
  target.searchParams.set('return', current.pathname + current.search + current.hash)
  target.searchParams.set('reason', reason)
  return target.pathname + target.search
}

export function holdLoginRedirect(timeoutMs?: number): () => void {
  return loginNavigation.hold(timeoutMs)
}

export function goToLogin(reason: LoginReason = 'expired'): void {
  loginNavigation.go(reason)
}

export async function authRequest<T>(
  path: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  })
  const value: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const failure = value as AuthErrorResponse
    const seconds = Number(response.headers.get('retry-after'))
    throw new SettingsFailure(
      response.status,
      typeof failure.error === 'string' ? failure.error : 'service_unavailable',
      Number.isFinite(seconds) && seconds > 0 ? seconds : failure.retryAfter,
    )
  }
  return value as T
}

export function settingsError(error: unknown): SettingsMessage {
  if (!(error instanceof SettingsFailure)) return { key: 'errorNetwork' }
  switch (error.code) {
    case 'invalid_credentials':
      return { key: 'settingsErrorInvalidCredentials' }
    case 'invalid_factor':
      return { key: 'settingsErrorInvalidFactor' }
    case 'invalid_input':
      return { key: 'settingsErrorInvalidInput' }
    case 'rate_limited':
    case 'busy':
      return { key: 'errorRateLimited', params: { seconds: error.retryAfter ?? 1 } }
    case 'invalid_challenge':
    case 'challenge_expired':
    case 'conflict':
      return { key: 'settingsErrorChallenge' }
    case 'totp_required':
      return { key: 'settingsErrorTotpRequired' }
    case 'unauthorized':
      return { key: 'errorUnauthorized' }
    case 'device_not_identified':
      return { key: 'deviceLogoutIdentificationRequired' }
    case 'device_logout_unconfirmed':
      return { key: 'deviceLogoutUnconfirmed' }
    default:
      return { key: error.status === 503 ? 'errorServiceUnavailable' : 'errorGeneric' }
  }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof SettingsFailure && error.status === 401 && error.code === 'unauthorized'
}

export type AccountStatus = MeResponse

export function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}

export async function accountOverview(signal?: AbortSignal): Promise<AccountStatus> {
  const value = await authRequest<Partial<AccountStatus> | null>(
    '/auth-remote/me',
    undefined,
    signal,
  )
  if (
    !value ||
    typeof value.username !== 'string' ||
    typeof value.totpEnabled !== 'boolean' ||
    typeof value.requireTotp !== 'boolean' ||
    !Number.isSafeInteger(value.createdAt) ||
    !Number.isSafeInteger(value.expiresAt) ||
    !Number.isSafeInteger(value.activeSessions) ||
    value.createdAt! < 0 ||
    value.expiresAt! <= value.createdAt! ||
    value.activeSessions! < 1
  )
    throw new SettingsFailure(503, 'service_unavailable')
  return value as AccountStatus
}
