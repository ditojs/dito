import { labelize, html, type Html } from '@ditojs/utils'
import DitoConfirmMessage from '../components/DitoConfirmMessage.vue'
import { getHtml, getText } from './html.ts'
import { getVerbs, type Services } from './services.ts'
import type { AdminContext, DialogOptions } from './AdminContext.ts'
import type { Field } from '../schema/index.ts'

type Message = string | Html
type DialogServices = Pick<Services, 'adminContext'>

export const transientNote = html([
  '<b>Note</b>: the parent still needs to be saved ' +
  'in order to persist this change.'
])

export async function confirm(
  { adminContext }: DialogServices,
  message: Message,
  { action = 'OK' }: { action?: string } = {}
) {
  const result = await showMessageDialog(adminContext, message, {
    buttons: {
      cancel: {},
      confirm: { type: 'submit', text: action }
    }
  })
  // Cancelled dialogs resolve with `undefined`:
  return result !== undefined
}

export function confirmDiscard(services: DialogServices) {
  return confirm(
    services,
    'You have unsaved changes. Do you want to discard them?',
    { action: 'Discard' }
  )
}

export async function prompt<$Value = unknown>(
  { adminContext }: DialogServices,
  message: Message,
  {
    action = 'OK',
    value = null,
    type = 'text'
  }: { action?: string; value?: $Value | null; type?: string } = {}
) {
  // Labels are cut off, so the message above labels the field instead, by the
  // id of its component path, unique across dialogs:
  const messageName = `dito-prompt-message-${++promptCount}`
  const result = await showMessageDialog<{ value: $Value }>(
    adminContext,
    message,
    {
      messageName,
      fields: {
        // Any type that holds a value, also the custom ones of apps, which
        // `Field` doesn't list:
        value: {
          type,
          label: false,
          labelledBy: messageName,
          autofocus: true
        } as Field
      },
      buttons: {
        cancel: {},
        confirm: { type: 'submit', text: action }
      },
      data: { value }
    }
  )
  return result?.value
}

// Escape closes the alert too, as it has only one button:
export async function alert(
  { adminContext }: DialogServices,
  message: Message,
  { action = 'OK' }: { action?: string } = {}
) {
  await showMessageDialog(adminContext, message, {
    buttons: {
      close: { type: 'submit', text: action }
    }
  })
}

// Transient removals still need the parent to be saved, so they are confirmed
// with the verbs for removing instead of deleting, and note that.
export async function confirmAndRemove(
  services: Services,
  {
    label,
    isTransient,
    remove
  }: {
    // The label of the item, which `html` renders:
    label: unknown
    isTransient: boolean
    // Returns `false` if there was nothing to remove:
    remove: () => unknown
  }
) {
  const verbs = getVerbs(services)
  const [verb, pastVerb] = isTransient
    ? [verbs.remove, verbs.removed]
    : [verbs.delete, verbs.deleted]
  const isConfirmed = await confirm(
    services,
    html`Do you really want to ${verb} ${label}?`,
    { action: labelize(verb) }
  )
  if (isConfirmed && (await remove()) !== false) {
    services.adminContext.notify({
      type: isTransient ? 'info' : 'success',
      title: 'Successfully Removed',
      text: [html`${label} was ${pastVerb}.`, isTransient && transientNote]
    })
  }
}

// Message dialogs resolve to their data, or to `undefined` when cancelled:
function showMessageDialog<$Result = Record<string, unknown>>(
  adminContext: AdminContext,
  message: Message,
  {
    messageName = 'message',
    fields,
    buttons,
    data
  }: Omit<DialogOptions, 'settings'> & { messageName?: string }
) {
  return adminContext.showDialog<$Result>({
    fields: {
      [messageName]: {
        type: 'component',
        component: DitoConfirmMessage,
        label: false
      },
      ...fields
    },
    buttons,
    data: { [messageName]: getHtml(message), ...data },
    // Messages are never empty, so neither is their text:
    settings: { label: getText(message)! }
  })
}

let promptCount = 0
