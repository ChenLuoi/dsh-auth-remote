/** Browser entry: the Host installs its capability fact before DSH boot. */
import type { Context } from '@deepseek-ai/cordis'
import type { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { IconShieldOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import { assertRemoteHostCapability, isAdministratorPage } from './adapters/dsh.js'
import { SecuritySection } from './settings/section.js'
import { monitorSession } from './settings/monitor.js'
import { installLocaleMemory } from './settings/locale-memory.js'
import { dictionaries, type MessageKey } from '../shared/i18n.js'
import settingsStyles from './settings/style.css'
import accountStyles from './account/style.css'
import { manualAccountBinding } from './account/config.js'
import { ManualAccountSetting } from './settings/manual-account-setting.js'
import { createElement } from 'react'
import { installManualAccountLogin, hasManualAccountClient } from './account/index.js'
import { installNativeDelegation } from './settings/delegation.js'
import { installDeviceManagement } from './settings/device-management.js'
import { installDirectoryPicker } from './adapters/directory-picker.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'auth-remote': MessageKey
  }
}

export const name = 'auth-remote'
export const inject = ['connection', 'slots', 'locale', 'remote.settings']

export function apply(ctx: Context): void {
  if (!isAdministratorPage()) return
  assertRemoteHostCapability(ctx)
  installDirectoryPicker(ctx)
  installLocaleMemory(ctx)
  ctx.effect(() => {
    const tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-auth-remote'
    tag.textContent = settingsStyles + accountStyles
    document.head.appendChild(tag)
    return () => tag.remove()
  }, 'auth-remote: settings styles')
  const session = monitorSession(ctx)
  ctx.effect(() => ctx.locale.register('auth-remote', dictionaries), 'auth-remote: dictionaries')
  const t = ctx.locale.bind('auth-remote')
  installManualAccountLogin(ctx)
  installNativeDelegation(ctx)
  installDeviceManagement(ctx, session)
  const slots = ctx.get('slots') as SlotCore & {
    inject(name: string, register: () => () => void): void
  }
  slots.inject('settings.section', () =>
    slots.register(
      {
        name: 'settings.section',
        id: 'security',
        order: 90,
        locale: 'auth-remote',
        label: () => t('settingsSectionLabel'),
      },
      (props) =>
        createElement(SecuritySection, {
          ...props,
          locale: ctx.locale.getSnapshot().active,
          manualAccountSetting: createElement(ManualAccountSetting, {
            binding: manualAccountBinding(ctx),
            t,
            clientAvailable: hasManualAccountClient(ctx),
          }),
        }),
    ),
  )
  slots.inject('settings.section.icon', () =>
    slots.register({ name: 'settings.section.icon', id: 'security' }, ({ size }) =>
      createElement(IconShieldOutlineMedium, { size }),
    ),
  )
}
