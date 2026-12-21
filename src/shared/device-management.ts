export const DEVICE_LOGOUT_PATH = '/auth-remote/devices/logout'

export type DeviceManagementAccess =
  | { registration: 'unregistered' | 'pending'; canLogout: false }
  | { registration: 'confirmed'; loginId: string; canLogout: boolean }

const deviceIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u

export function isConfirmedDeviceId(value: unknown): value is string {
  return typeof value === 'string' && deviceIdPattern.test(value)
}

export interface DeviceLogoutCommand {
  requestId: string
  deviceId: string
  confirmed: true
  code?: string
}

export interface DeviceLogoutResponse {
  status: 'completed'
}
