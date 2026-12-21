import { DAY_MS, isDelegatedSessionDays } from '../shared/delegation.js'
import { isConfirmedDeviceId } from '../shared/device-management.js'

/** The only persisted representation of account and full-session state. */
export const STATE_SCHEMA_VERSION = 3

export interface PasswordRecord {
  salt: string
  hash: string
}

export interface TotpRecord {
  secret: string
  lastUsedStep: number | null
  backupCodeHashes: string[]
}

export interface AccountRecord {
  id: string
  username: string
  password: PasswordRecord
  totp: TotpRecord | null
  securityVersion: number
}

export interface SessionRecord {
  accountId: string
  securityVersion: number
  source: 'password' | 'delegated'
  createdAt: number
  expiresAt: number
  device: SessionDevice
}

export interface DeviceDisplay {
  kind: string
  secure: boolean
  model: string | null
  platform: string | null
  platformVersion: string | null
  browser: { name: string; version: string | null } | null
}

export type SessionDevice =
  | null
  | { loginId: string; deviceId: null }
  | { loginId: string; deviceId: string; display: DeviceDisplay }

export interface AuthState {
  schemaVersion: typeof STATE_SCHEMA_VERSION
  revision: number
  account: AccountRecord | null
  /** Keys are SHA-256 token hashes, never bearer tokens. */
  sessions: Record<string, SessionRecord>
}

export function emptyState(): AuthState {
  return { schemaVersion: STATE_SCHEMA_VERSION, revision: 0, account: null, sessions: {} }
}

function record(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`auth-remote: invalid ${label}`)
  const entries = Object.keys(value)
  if (entries.length !== keys.length || entries.some((key) => !keys.includes(key)))
    throw new Error(`auth-remote: invalid ${label} fields`)
  return value as Record<string, unknown>
}

function integer(value: unknown, label: string, min = 0): number {
  if (!Number.isSafeInteger(value) || (value as number) < min)
    throw new Error(`auth-remote: invalid ${label}`)
  return value as number
}

function nonempty(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`auth-remote: invalid ${label}`)
  return value
}

function hex(value: unknown, bytes: number, label: string): string {
  if (typeof value !== 'string' || !new RegExp(`^[a-f0-9]{${bytes * 2}}$`, 'u').test(value))
    throw new Error(`auth-remote: invalid ${label}`)
  return value
}

function digest(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value))
    throw new Error(`auth-remote: invalid ${label}`)
  return value
}

const loginIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u

function deviceText(value: unknown, label: string): string {
  const text = nonempty(value, label)
  if (text.length > 256 || /[\u0000-\u001f\u007f]/u.test(text))
    throw new Error(`auth-remote: invalid ${label}`)
  return text
}

function optionalDeviceText(value: unknown, label: string): string | null {
  return value === null ? null : deviceText(value, label)
}

function validateDevice(value: unknown): SessionDevice {
  if (value === null) return null
  const candidate = value as { deviceId?: unknown } | undefined
  const entry = record(
    value,
    candidate?.deviceId === null ? ['loginId', 'deviceId'] : ['loginId', 'deviceId', 'display'],
    'session device',
  )
  const loginId = nonempty(entry.loginId, 'device login id')
  if (!loginIdPattern.test(loginId)) throw new Error('auth-remote: invalid device login id')
  if (entry.deviceId === null) return { loginId, deviceId: null }
  const deviceId = nonempty(entry.deviceId, 'confirmed device id')
  if (!isConfirmedDeviceId(deviceId)) throw new Error('auth-remote: invalid confirmed device id')
  const info = record(
    entry.display,
    ['kind', 'secure', 'model', 'platform', 'platformVersion', 'browser'],
    'device display',
  )
  if (typeof info.secure !== 'boolean')
    throw new Error('auth-remote: invalid device security display')
  const browser =
    info.browser === null ? null : record(info.browser, ['name', 'version'], 'device browser')
  return {
    loginId,
    deviceId,
    display: {
      kind: deviceText(info.kind, 'device kind'),
      secure: info.secure,
      model: optionalDeviceText(info.model, 'device model'),
      platform: optionalDeviceText(info.platform, 'device platform'),
      platformVersion: optionalDeviceText(info.platformVersion, 'device platform version'),
      browser:
        browser === null
          ? null
          : {
              name: deviceText(browser.name, 'browser name'),
              version: optionalDeviceText(browser.version, 'browser version'),
            },
    },
  }
}

export function validateState(value: unknown): AuthState {
  const state = record(value, ['schemaVersion', 'revision', 'account', 'sessions'], 'state')
  const version = state.schemaVersion
  if (version !== 1 && version !== 2 && version !== STATE_SCHEMA_VERSION)
    throw new Error(`auth-remote: unsupported state schema version ${String(state.schemaVersion)}`)
  const revision = integer(state.revision, 'revision')
  let account: AccountRecord | null = null
  if (state.account !== null) {
    const entry = record(
      state.account,
      ['id', 'username', 'password', 'totp', 'securityVersion'],
      'account',
    )
    const password = record(entry.password, ['salt', 'hash'], 'password record')
    let totp: TotpRecord | null = null
    if (entry.totp !== null) {
      const factor = record(
        entry.totp,
        ['secret', 'lastUsedStep', 'backupCodeHashes'],
        'TOTP record',
      )
      if (!Array.isArray(factor.backupCodeHashes) || factor.backupCodeHashes.length > 10)
        throw new Error('auth-remote: invalid backup code hashes')
      if (typeof factor.secret !== 'string' || !/^[A-Z2-7]{32}$/u.test(factor.secret))
        throw new Error('auth-remote: invalid TOTP secret')
      totp = {
        secret: factor.secret,
        lastUsedStep:
          factor.lastUsedStep === null ? null : integer(factor.lastUsedStep, 'TOTP step'),
        backupCodeHashes: factor.backupCodeHashes.map((hash) => digest(hash, 'backup code hash')),
      }
      if (new Set(totp.backupCodeHashes).size !== totp.backupCodeHashes.length)
        throw new Error('auth-remote: duplicate backup code hash')
    }
    const username = nonempty(entry.username, 'username')
    if ([...username].length > 64 || /[\u0000-\u001f\u007f]/u.test(username))
      throw new Error('auth-remote: invalid username')
    account = {
      id: hex(entry.id, 16, 'account id'),
      username,
      password: {
        salt: hex(password.salt, 32, 'password salt'),
        hash: hex(password.hash, 64, 'password hash'),
      },
      totp,
      securityVersion: integer(entry.securityVersion, 'security version', 1),
    }
  }
  const sessions = state.sessions
  if (typeof sessions !== 'object' || sessions === null || Array.isArray(sessions))
    throw new Error('auth-remote: invalid sessions')
  const validatedSessions: Record<string, SessionRecord> = Object.create(null)
  const loginIds = new Set<string>()
  const fields = ['accountId', 'securityVersion', 'createdAt', 'expiresAt']
  if (version !== 1) fields.push('source')
  if (version === STATE_SCHEMA_VERSION) fields.push('device')
  for (const [hash, value] of Object.entries(sessions)) {
    digest(hash, 'session token hash')
    const session = record(value, fields, 'session')
    // Version 1 only issued sessions after password login.
    const source = version === 1 ? 'password' : session.source
    if (source !== 'password' && source !== 'delegated')
      throw new Error('auth-remote: invalid session source')
    const createdAt = integer(session.createdAt, 'session creation')
    const expiresAt = integer(session.expiresAt, 'session expiry')
    if (!account || session.accountId !== account.id || expiresAt <= createdAt)
      throw new Error('auth-remote: invalid session account or lifetime')
    if (source === 'delegated' && !isDelegatedSessionDays((expiresAt - createdAt) / DAY_MS))
      throw new Error('auth-remote: invalid delegated session lifetime')
    const securityVersion = integer(session.securityVersion, 'session security version', 1)
    const device = version === STATE_SCHEMA_VERSION ? validateDevice(session.device) : null
    if (device !== null) {
      if (securityVersion !== account.securityVersion || loginIds.has(device.loginId))
        throw new Error('auth-remote: invalid or duplicate device login association')
      loginIds.add(device.loginId)
    }
    validatedSessions[hash] = {
      accountId: account.id,
      securityVersion,
      source,
      createdAt,
      expiresAt,
      device,
    }
  }
  return { schemaVersion: STATE_SCHEMA_VERSION, revision, account, sessions: validatedSessions }
}
