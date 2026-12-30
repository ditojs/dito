import { expectTypeOf, assertType, describe, it } from 'vitest'
import type { Buttons, FormSchema, ViewSchema } from '@ditojs/admin'
import type { Entry } from './fixtures.ts'

describe('Buttons', () => {
  it('removes the default buttons of forms with `false`', () => {
    assertType<FormSchema<Entry>>({
      type: 'form',
      buttons: { cancel: false, submit: false }
    })
    // @ts-expect-error - only forms have default buttons
    assertType<ViewSchema<Entry>>({ type: 'view', buttons: { submit: false } })
  })

  it('accepts button without type', () => {
    assertType<Buttons<Entry>>({
      save: { text: 'Save' }
    })
  })

  it('accepts button with type', () => {
    assertType<Buttons<Entry>>({
      save: { type: 'button', text: 'Save' }
    })
  })

  it('click callback receives typed item', () => {
    assertType<Buttons<Entry>>({
      save: {
        text: 'Save',
        onClick({ item }) {
          expectTypeOf(item).not.toBeAny()
          expectTypeOf(item).toHaveProperty('id')
          expectTypeOf(item).toHaveProperty('title')
          expectTypeOf(item.id).toBeNumber()
          expectTypeOf(item.title).toBeString()
        }
      }
    })
  })

  it('rejects invalid button type', () => {
    assertType<Buttons<Entry>>({
      save: {
        // @ts-expect-error 'text' is not a valid button type
        type: 'text',
        text: 'Save'
      }
    })
  })
})
