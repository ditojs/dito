import { mountSchema, mountForm } from '../test/mount.ts'
import type { SchemaContext } from '../../types/index.d.ts'

describe('DitoCheckboxType', () => {
  it('checks the checkbox for `true` and writes the checked state', async () => {
    const { findField, data } = await mountSchema({
      schema: { fields: { isRead: { type: 'checkbox' } } },
      data: { isRead: true }
    })
    const checkbox = findField('isRead').find<HTMLInputElement>(
      'input[type="checkbox"]'
    )
    expect(checkbox.element.checked).toBe(true)
    await checkbox.setValue(false)
    expect(data.isRead).toBe(false)
  })

  it('disables readonly checkboxes, as only text fields support readonly', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: { isRead: { type: 'checkbox', readonly: true } }
      }
    })
    const checkbox = findField('isRead').find('input')
    expect(checkbox.attributes('disabled')).toBeDefined()
  })

  // `null` is the state of not being answered yet:
  it('sends `null` for new checkboxes, and `false` with `nullable: false`', async () => {
    const { submit } = await mountForm({
      schema: {
        fields: {
          isRead: { type: 'checkbox' },
          isPublic: { type: 'checkbox', nullable: false }
        }
      },
      request: ({ data }) => ({ data })
    })
    expect(await submit()).toEqual({ isRead: null, isPublic: false })
  })
})

describe('DitoSwitchType', () => {
  it('defaults to `false`, toggles the value and follows its label', async () => {
    const { findField, data } = await mountSchema({
      schema: {
        fields: {
          isPublic: {
            type: 'switch',
            label: ({ value }: SchemaContext) => (value ? 'Public' : 'Private')
          }
        }
      }
    })
    expect(data.isPublic).toBe(false)
    const control = findField('isPublic').find('[role="switch"]')
    expect(control.attributes('aria-label')).toBe('Private')
    await control.trigger('click')
    expect(data.isPublic).toBe(true)
    expect(control.attributes('aria-label')).toBe('Public')
  })

  it('displays the labels of the checked state', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: {
        fields: {
          isPublic: {
            type: 'switch',
            labels: { checked: 'Public', unchecked: 'Private' }
          }
        }
      },
      data: { isPublic: true }
    })
    const label = () => findField('isPublic').find('.dito-switch__label')
    expect(label().text()).toBe('Public')
    data.isPublic = false
    await settle()
    expect(label().text()).toBe('Private')
  })

  it('sends the switched value', async () => {
    const { findField, submit } = await mountForm({
      schema: { fields: { isPublic: { type: 'switch' } } },
      data: { isPublic: false },
      request: ({ data }) => ({ data })
    })
    await findField('isPublic').find('[role="switch"]').trigger('click')
    expect(await submit()).toMatchObject({ isPublic: true })
  })
})
