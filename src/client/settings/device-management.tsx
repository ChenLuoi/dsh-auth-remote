import type { Context } from '@deepseek-ai/cordis'
import type { SlotCore, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type JSX,
} from 'react'
import { DELEGATION_CAPABILITY } from '../../shared/delegation.js'
import {
  DEVICE_LOGOUT_PATH,
  isConfirmedDeviceId,
  type DeviceLogoutResponse,
} from '../../shared/device-management.js'
import { authRequest, newRequestId, SettingsFailure } from './api.js'
import {
  CancelButton,
  OperationError,
  SecurityDialog,
  useSecurityOperation,
  type SecurityTranslate,
} from './dialog.js'
import type { SessionMonitor } from './monitor.js'

const extensions = 'settings.remoteConnection.extensions'
const devicesEntry = 'devices'

interface NativeLogoutState {
  available: boolean
  pending: Pick<ReadonlyMap<string, string>, 'has'>
}

interface NativeDeviceProps {
  useDeviceLogout<T>(select: (state: NativeLogoutState) => T): T
  useLocale<T>(select: (state: { active: string }) => T): T
  logoutDevice(deviceId: string, name: string): void
}

type Slots = Pick<SlotCore, 'entries' | 'subscribe'> & {
  inject(name: string, register: () => () => void): void
  register(
    options: StoredEntry['options'] & {
      name: string
      locale: string
      inject: NonNullable<StoredEntry['inject']>
    },
    component: ComponentType<NativeDeviceProps>,
  ): () => void
}

interface Gesture {
  deviceId: string
  name: string
  requestId: string
  loginId: string
}

function DeviceLogoutDialog({
  gesture,
  requireFactor,
  disabled,
  t,
  close,
}: {
  gesture: Gesture
  requireFactor: boolean
  disabled: boolean
  t: SecurityTranslate
  close: () => void
}): JSX.Element {
  const { busy, message, run } = useSecurityOperation()
  const request = useRef<AbortController>(null)
  const autoSubmitted = useRef(false)
  const { deviceId, name, requestId } = gesture
  const submit = useCallback(
    (code?: string) => {
      if (disabled || request.current) return
      const controller = new AbortController()
      request.current = controller
      void run(
        () =>
          authRequest<DeviceLogoutResponse>(
            DEVICE_LOGOUT_PATH,
            {
              deviceId,
              requestId,
              confirmed: true,
              ...(code !== undefined ? { code } : {}),
            },
            controller.signal,
          ),
        (response) => {
          if (response.status !== 'completed')
            throw new SettingsFailure(503, 'device_logout_unconfirmed')
          close()
        },
        controller.signal,
      ).finally(() => {
        if (request.current === controller) request.current = null
      })
    },
    [deviceId, requestId, disabled, close, run],
  )
  useEffect(() => {
    // The native row has already collected the user's confirmation.
    if (requireFactor || disabled || autoSubmitted.current) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      autoSubmitted.current = true
      submit()
    })
    return () => {
      cancelled = true
    }
  }, [requireFactor, disabled, submit])
  useEffect(() => () => request.current?.abort(), [])

  return (
    <SecurityDialog
      title={t(requireFactor ? 'deviceLogoutVerify' : 'deviceLogoutTitle', { name })}
      t={t}
      close={close}
      busy={busy}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const code = new FormData(event.currentTarget).get('code')
          submit(typeof code === 'string' ? code.trim() : undefined)
        }}
      >
        {requireFactor && (
          <label className="auth-remote-field">
            {t('settingsCurrentCode')}
            <input name="code" autoComplete="one-time-code" disabled={busy || disabled} required />
          </label>
        )}
        {busy && <p role="status">{t('deviceLogoutPending')}</p>}
        <OperationError message={message} t={t} />
        <div className="auth-remote-dialog-actions">
          <CancelButton t={t} close={close} busy={busy} />
          <button
            className="auth-remote-button auth-remote-primary"
            type="submit"
            disabled={busy || disabled}
          >
            {t(message ? 'settingsRetry' : 'deviceLogoutConfirm')}
          </button>
        </div>
      </form>
    </SecurityDialog>
  )
}

/** Shadow the native device entry in its own list cell and retain its resource and display. */
export function installDeviceManagement(ctx: Context, session: SessionMonitor): void {
  if (Reflect.get(globalThis, DELEGATION_CAPABILITY) !== true) return
  const slots = ctx.get('slots') as unknown as Slots
  const t = ctx.locale.bind('auth-remote')
  slots.inject(extensions, () => {
    let registered: StoredEntry | undefined
    let remove: (() => void) | undefined
    const wrappers = new WeakSet<object>()
    const update = () => {
      const native = slots
        .entries(extensions)
        .find(
          (entry) =>
            entry.options.id === devicesEntry &&
            entry.locale === 'remoteDevices' &&
            typeof entry.component === 'function' &&
            !wrappers.has(entry.component),
        )
      if (native === registered) return
      registered = native
      remove?.()
      remove = undefined
      if (!native?.inject) return
      const Native = native.component as ComponentType<NativeDeviceProps>
      function DevicePanel(props: NativeDeviceProps): JSX.Element | null {
        const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot)
        const status = snapshot.account
        const access = status?.deviceManagement
        const loginId = access?.registration === 'confirmed' ? access.loginId : undefined
        const nativeAvailable = props.useDeviceLogout((state) => state.available)
        const nativePending = props.useDeviceLogout((state) => state.pending)
        const pending = useMemo(
          () => ({ has: (id: string) => !isConfirmedDeviceId(id) || nativePending.has(id) }),
          [nativePending],
        )
        props.useLocale((state) => state.active)
        const canLogout = nativeAvailable && access?.canLogout === true
        const canSubmit = canLogout && snapshot.state === 'authenticated'
        const [gesture, setGesture] = useState<Gesture>()
        const close = useCallback(() => setGesture(undefined), [])
        useEffect(() => {
          if (
            snapshot.state === 'lost' ||
            (snapshot.state === 'authenticated' && gesture?.loginId !== loginId)
          )
            close()
        }, [snapshot.state, gesture, loginId, close])
        if (!status || !access) return null
        return (
          <div data-auth-remote-device-management="">
            {access.registration === 'unregistered' && <p>{t('deviceManagementUnregistered')}</p>}
            <Native
              {...props}
              useDeviceLogout={(select) => select({ available: canSubmit, pending })}
              logoutDevice={(deviceId, name) => {
                if (canSubmit && loginId && isConfirmedDeviceId(deviceId))
                  setGesture({ deviceId, name, loginId, requestId: newRequestId() })
              }}
            />
            {gesture && gesture.loginId === loginId && (
              <DeviceLogoutDialog
                gesture={gesture}
                requireFactor={status.totpEnabled}
                disabled={!canSubmit}
                t={t}
                close={close}
              />
            )}
          </div>
        )
      }
      wrappers.add(DevicePanel)
      remove = slots.register(
        {
          ...native.options,
          name: extensions,
          locale: 'remoteDevices',
          priority: (native.options.priority ?? 0) - 1,
          inject: native.inject,
        },
        DevicePanel,
      )
    }
    const stop = slots.subscribe(extensions, update)
    try {
      update()
    } catch (error) {
      stop()
      remove?.()
      throw error
    }
    return () => {
      stop()
      remove?.()
    }
  })
}
