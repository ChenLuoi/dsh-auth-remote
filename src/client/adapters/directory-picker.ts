import type { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'
import { DIRECTORY_PICKER_BACKEND } from '../../shared/directory-picker.js'

const browseFactory = 'directory.browser.web'
const directoryFactory = 'directory.browser'
const workspaceFlows = [
  'conversation.hero.workspace.directoryFlow',
  'sidebar.workspaces.directoryFlow',
  'workspace.picker.directoryFlow',
  'workspace.dialogs.directoryFlow',
] as const

interface DirectoryFlowOwnerProps {
  open: boolean
  busy: boolean
  onPicked(path: string): void
  onCancel(): void
  onError(message: string): void
}

interface DirectoryFlowProps extends DirectoryFlowOwnerProps {
  renderFactorySlot(
    name: typeof browseFactory | typeof directoryFactory,
    props: DirectoryFlowOwnerProps,
    options: { fallback: null },
  ): ReactNode
}

interface DirectorySlots {
  registerFactory(
    options: { name: typeof directoryFactory; scope: 'root' },
    render: (props: DirectoryFlowProps) => ReactNode,
  ): () => void
  register(
    options: { name: (typeof workspaceFlows)[number] },
    render: (props: DirectoryFlowProps) => ReactNode,
  ): () => void
  inject(name: (typeof workspaceFlows)[number], register: () => () => void): () => void
}

function BrowseDirectory({
  renderFactorySlot,
  open,
  busy,
  onPicked,
  onCancel,
  onError,
}: DirectoryFlowProps) {
  return renderFactorySlot(
    browseFactory,
    { open, busy, onPicked, onCancel, onError },
    { fallback: null },
  )
}

function WorkspaceDirectory({
  renderFactorySlot,
  open,
  busy,
  onPicked,
  onCancel,
  onError,
}: DirectoryFlowProps) {
  return renderFactorySlot(
    directoryFactory,
    { open, busy, onPicked, onCancel, onError },
    { fallback: null },
  )
}

/** The slot and Factory registrations are effects of the client entry's fiber. */
export function installDirectoryPicker(ctx: Context): void {
  const backend = Reflect.get(globalThis, DIRECTORY_PICKER_BACKEND) as { kind?: string } | undefined
  if (backend?.kind !== 'browse') return
  const slots = ctx.get('slots') as DirectorySlots
  slots.registerFactory({ name: directoryFactory, scope: 'root' }, BrowseDirectory)
  for (const name of workspaceFlows) {
    slots.inject(name, () => slots.register({ name }, WorkspaceDirectory))
  }
}
