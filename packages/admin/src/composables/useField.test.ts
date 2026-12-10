import { vi } from 'vitest'
import { flushPromises, type DOMWrapper } from '@vue/test-utils'
import { CalendarDate, CalendarDateTime } from '@internationalized/date'
import {
  mountSchema,
  mountForm,
  enterValue,
  stubConfirm,
  type Vm
} from '../test/mount.ts'
import type { Data, Schema } from '../utils/types.ts'
import type { InputSchema, SchemaContext } from '../../types/index.d.ts'

describe('useField()', () => {
  describe('focusing', () => {
    it('focuses the input of input components', async () => {
      const focus = vi.fn()
      const blur = vi.fn()
      const { focusField, findField } = await mountSchema({
        schema: {
          fields: { title: { type: 'text', onFocus: focus, onBlur: blur } }
        },
        data: { title: 'Emma' }
      })
      const input = findField('title').find('input').element
      await focusField('title')
      await flushPromises()
      expect(document.activeElement).toBe(input)
      expect(focus).toHaveBeenCalledOnce()
      expect(focus.mock.calls[0][0].value).toBe('Emma')
      input.blur()
      await flushPromises()
      expect(blur).toHaveBeenCalledOnce()
    })

    it('focuses native element refs themselves', async () => {
      const { focusField, findField } = await mountSchema({
        schema: { fields: { summary: { type: 'textarea' } } },
        data: { summary: 'A novel' }
      })
      const textarea = findField('summary').element
      expect(textarea.tagName).toBe('TEXTAREA')
      await focusField('summary')
      expect(document.activeElement).toBe(textarea)
    })

    it(`skips root nodes that can't be focused without an element ref`, async () => {
      const { focusField } = await mountSchema({
        schema: { fields: { gap: { type: 'spacer' } } }
      })
      await expect(focusField('gap')).resolves.toBe(undefined)
    })
  })

  describe('validation', () => {
    const mountRequiredTitle = (title: string | null) =>
      mountSchema({
        schema: {
          fields: { title: { type: 'text', required: true } }
        },
        data: { title }
      })

    // Edits and leaves the field like the user does, which validates it:
    async function edit(input: DOMWrapper<HTMLInputElement>, value: string) {
      await input.trigger('focus')
      await enterValue(input, value)
      await input.trigger('blur')
    }

    it(`doesn't validate fields that are left without edits`, async () => {
      const { findField, getErrors, settle } = await mountRequiredTitle(null)
      const input = findField('title').find('input')
      await input.trigger('focus')
      await input.trigger('blur')
      await settle()
      expect(getErrors('title')).toEqual([])
    })

    it('shows the errors on blur until the value changes', async () => {
      const { findField, getErrors, dataModel, data, settle } =
        await mountRequiredTitle('Emma')
      await edit(findField('title').find('input'), '')
      await settle()
      expect(getErrors('title')).toEqual(['The title field is required.'])
      // E.g. a button that generates the value:
      dataModel.set({ data, name: 'title', dataPath: 'title' }, 'Emma')
      await settle()
      expect(getErrors('title')).toEqual([])
    })

    it('keeps the errors of the field on blur', async () => {
      const { findField, getErrors, dataModel, settle } =
        await mountRequiredTitle('Emma')
      dataModel.errors.add('title', 'Unable to load the titles.')
      await edit(findField('title').find('input'), '')
      await settle()
      expect(getErrors('title')).toEqual([
        'The title field is required.',
        'Unable to load the titles.'
      ])
    })

    it('runs the checks of all fields of the value on blur', async () => {
      const { wrapper, getErrors, settle } = await mountSchema({
        schema: {
          fields: {
            main: {
              type: 'section',
              fields: { title: { type: 'text', required: true } }
            },
            details: {
              type: 'section',
              fields: { title: { type: 'text', minLength: 3 } }
            }
          }
        },
        data: { title: 'Emma' }
      })
      await edit(wrapper.find('input[name="title"]'), 'Em')
      await settle()
      expect(getErrors('title')).toEqual([
        'The Title field must be at least 3 characters long.'
      ])
    })

    it('shows the errors of the value right after it changed', async () => {
      const { findField, getErrors, settle } = await mountRequiredTitle('Emma')
      await edit(findField('title').find('input'), '')
      await settle()
      expect(getErrors('title')).toEqual(['The title field is required.'])
    })

    describe('validate()', () => {
      const mountIsbn = (
        isbn: string | null,
        validate: InputSchema['validate']
      ) =>
        mountSchema({
          schema: { fields: { isbn: { type: 'text', validate } } },
          data: { isbn }
        })

      const getBlurErrors = async (
        isbn: string | null,
        validate: InputSchema['validate']
      ) => {
        const { findField, getErrors, settle } = await mountIsbn(null, validate)
        // Inputs show `null` as an empty value:
        await edit(findField('isbn').find('input'), isbn as string)
        await settle()
        return getErrors('isbn')
      }

      it('fails with the default message on blur when it returns `false`', async () => {
        expect(await getBlurErrors('123', () => false)).toEqual([
          'The isbn field is invalid.'
        ])
      })

      it('fails with the message that it returns', async () => {
        expect(
          await getBlurErrors('123', () => 'must have 13 digits')
        ).toEqual(['The isbn field must have 13 digits.'])
      })

      it('passes when it returns `true` or `undefined`', async () => {
        expect(await getBlurErrors('123', () => true)).toEqual([])
        expect(await getBlurErrors('123', () => undefined)).toEqual([])
      })

      it('skips empty values', async () => {
        const validate = vi.fn(() => false)
        expect(await getBlurErrors('', validate)).toEqual([])
        expect(await getBlurErrors(null, validate)).toEqual([])
        expect(validate).not.toHaveBeenCalled()
      })

      it('receives the `item` and the formatted `value`', async () => {
        const validate = vi.fn(({ value }: SchemaContext) =>
          /^\d{13}$/.test(value)
        )
        const { getContext, findField, getErrors, settle } = await mountSchema({
          schema: {
            fields: {
              isbn: {
                type: 'text',
                formatValue: ({ value }: SchemaContext) =>
                  value.replaceAll('-', ''),
                validate
              }
            }
          },
          data: { isbn: '978-0-14-143951-8' }
        })
        await edit(findField('isbn').find('input'), '978-0-14-143951-8')
        await settle()
        expect(getErrors('isbn')).toEqual([])
        expect(getContext('isbn').isValid()).toBe(true)
        expect(validate).toHaveBeenCalledTimes(2)
        for (const [context] of validate.mock.calls) {
          expect(context.value).toBe('9780141439518')
          expect(context.item).toEqual({ isbn: '978-0-14-143951-8' })
        }
      })

      it('fails `isValid()`', async () => {
        const { getContext } = await mountIsbn('123', () => false)
        expect(getContext('isbn').isValid()).toBe(false)
      })

      it('fails the submit, also in nested forms', async () => {
        const { submit, getErrors } = await mountForm({
          schema: {
            fields: {
              editions: {
                type: 'list',
                inlined: true,
                form: {
                  type: 'form',
                  fields: {
                    format: { type: 'text' },
                    isbn: {
                      type: 'text',
                      validate: ({ item, value }: SchemaContext) =>
                        item.format !== 'ebook' && value.length !== 13
                          ? 'must have 13 digits'
                          : true
                    }
                  }
                }
              }
            }
          },
          data: {
            editions: [
              { format: 'ebook', isbn: '123' },
              { format: 'paperback', isbn: '123' }
            ]
          }
        })
        expect(await submit()).toBe(null)
        expect(getErrors('editions/0/isbn')).toEqual([])
        expect(getErrors('editions/1/isbn')).toEqual([
          'The Isbn field must have 13 digits.'
        ])
      })
    })
  })

  describe('events', () => {
    it('emits the change of the parsed value', async () => {
      const change = vi.fn()
      const { findField, data } = await mountSchema({
        schema: {
          fields: {
            title: {
              type: 'text',
              formatValue: ({ value }: SchemaContext) => value?.toUpperCase(),
              parseValue: ({ value }: SchemaContext) => value.toLowerCase(),
              onChange: change
            }
          }
        },
        data: { title: 'emma' }
      })
      const input = findField('title').find('input')
      expect(input.element.value).toBe('EMMA')
      await enterValue(input, 'PERSUASION')
      expect(data.title).toBe('persuasion')
      expect(change).toHaveBeenCalledOnce()
      expect(change.mock.calls[0][0].value).toBe('persuasion')
    })
  })

  // `input` fires for each edit that changes the value, `change` once the edit
  // is done. Both bubble to the form with the data paths of the edited values:
  describe('input', () => {
    const mountWithEvents = async (
      fields: Schema,
      options: { data?: Data } = {}
    ) => {
      const events: unknown[][] = []
      const result = await mountForm({
        schema: {
          fields,
          onInput: ({ dataPath, value }: SchemaContext) => {
            events.push(['input', dataPath, value])
          },
          onChange: ({ dataPath }: SchemaContext) => {
            events.push(['change', dataPath])
          }
        },
        ...options
      })
      return { events, ...result }
    }

    const typeText = async (
      input: DOMWrapper<HTMLInputElement>,
      ...texts: string[]
    ) => {
      for (const text of texts) {
        input.element.value = text
        await input.trigger('input')
      }
      await flushPromises()
    }

    it('bubbles the input of each keystroke, and the change once done', async () => {
      const { findField, events, settle } = await mountWithEvents(
        {
          title: { type: 'text' },
          author: {
            type: 'object',
            inlined: true,
            form: { type: 'form', fields: { name: { type: 'text' } } }
          }
        },
        { data: { title: null, author: { name: null } } }
      )
      const input = findField('author/name').find('input')
      await input.trigger('focus')
      await typeText(input, 'J', 'Ja')
      await input.trigger('change')
      await settle()
      expect(events).toEqual([
        ['input', 'author/name', 'J'],
        ['input', 'author/name', 'Ja'],
        ['change', 'author/name']
      ])
    })

    it('stops bubbling inputs when a handler returns `false`', async () => {
      const { findField, events } = await mountWithEvents({
        title: { type: 'text', onInput: () => false },
        author: { type: 'text' }
      })
      await typeText(findField('title').find('input'), 'Emma')
      await typeText(findField('author').find('input'), 'Austen')
      expect(events).toEqual([['input', 'author', 'Austen']])
    })

    it('emits input together with change for picked choices', async () => {
      const { findField, events, settle } = await mountWithEvents({
        genre: { type: 'select', options: ['novel', 'poetry'] },
        isAvailable: { type: 'checkbox' },
        isEbook: { type: 'switch' },
        format: { type: 'radio', options: ['paperback', 'hardcover'] }
      })
      await findField('genre').find('select').setValue('poetry')
      await findField('isAvailable').find('input').setValue(true)
      await findField('isEbook').find('[role="switch"]').trigger('click')
      await findField('format').findAll('input')[1].setValue(true)
      await settle()
      expect(events).toEqual([
        ['input', 'genre', 'poetry'],
        ['change', 'genre'],
        ['input', 'isAvailable', true],
        ['change', 'isAvailable'],
        ['input', 'isEbook', true],
        ['change', 'isEbook'],
        ['input', 'format', 'hardcover'],
        ['change', 'format']
      ])
    })

    it(`emits input for picked options of multiselects, not for searches`, async () => {
      const { findField, events, settle } = await mountWithEvents({
        genre: {
          type: 'multiselect',
          searchable: true,
          options: ['novel', 'poetry']
        }
      })
      const field = findField('genre')
      await field.find('.dito-multiselect__input').trigger('focus')
      await flushPromises()
      await field.find('.dito-multiselect__input').setValue('poe')
      await flushPromises()
      expect(events).toEqual([])
      await field.find('.dito-multiselect__option').trigger('click')
      await settle()
      expect(events).toEqual([
        ['input', 'genre', 'poetry'],
        ['change', 'genre']
      ])
    })

    it('emits input together with change for added and removed items', async () => {
      const { findField, events, settle } = await mountWithEvents(
        {
          chapters: {
            type: 'list',
            inlined: true,
            creatable: true,
            deletable: true,
            form: { type: 'form', fields: { title: { type: 'text' } } }
          }
        },
        { data: { chapters: [{ title: 'One' }] } }
      )
      const field = findField('chapters')
      await field.find('button.dito-create-button').trigger('click')
      await settle()
      stubConfirm(true)
      await field.find('.dito-button--remove').trigger('click')
      await settle()
      expect(events.map(([event, dataPath]) => [event, dataPath])).toEqual([
        ['input', 'chapters'],
        ['change', 'chapters'],
        ['input', 'chapters'],
        ['change', 'chapters']
      ])
    })

    describe('color', () => {
      beforeEach(() => {
        // The color picker's popup waits for its layout, which happy-dom lacks.
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(
          100
        )
      })

      it('emits input for picked colors, and change once closed', async () => {
        const { getComponent, events, settle } = await mountWithEvents(
          { background: { type: 'color' } },
          { data: { background: '#ff8000' } }
        )
        const color = getComponent('background')!
        color.showPopup = true
        await settle()
        color.setPickerColor('#0000ff')
        color.setPickerColor('#00ff00')
        color.showPopup = false
        await vi.waitFor(() => expect(events).toHaveLength(3))
        expect(events).toEqual([
          ['input', 'background', '#0000ff'],
          ['input', 'background', '#00ff00'],
          ['change', 'background']
        ])
      })

      it('emits input and change for entered colors once written', async () => {
        const { findField, getComponent, events } = await mountWithEvents(
          { background: { type: 'color' } },
          { data: { background: '#ff8000' } }
        )
        const input = findField('background').find('input')
        await input.trigger('focus')
        await typeText(input, '00f', '00ff00')
        expect(events).toEqual([])
        await input.trigger('blur')
        // The focused input opened the picker, which still counts as editing:
        getComponent('background')!.showPopup = false
        await vi.waitFor(() => expect(events).toHaveLength(2))
        expect(events).toEqual([
          ['input', 'background', '#00ff00'],
          ['change', 'background']
        ])
      })
    })

    it.each([
      ['date', new CalendarDate(2026, 5, 14)],
      ['datetime', new CalendarDateTime(2026, 5, 14, 9, 30)],
      ['time', new CalendarDateTime(2026, 5, 14, 9, 30)]
    ])(
      'emits input for each entered %s, and change once blurred',
      async (type, date) => {
        const { findField, getComponent, events, settle } =
          await mountWithEvents({ publishedAt: { type } })
        const field = findField('publishedAt')
        const element = getComponent('publishedAt')!.$refs.element as Vm
        await field.trigger('focusin')
        for (const value of [date, date.add({ days: 1 })]) {
          element.$emit('update:modelValue', value)
          await settle()
        }
        expect(events.map(([event]) => event)).toEqual(['input', 'input'])
        await field.trigger('focusout')
        expect(events.map(([event]) => event)).toEqual([
          'input',
          'input',
          'change'
        ])
      }
    )

    it('emits change for dates once their calendar closes, if changed', async () => {
      const { findField, getComponent, events, settle } = await mountWithEvents(
        { publishedAt: { type: 'date' } },
        { data: { publishedAt: '2026-05-14' } }
      )
      const element = getComponent('publishedAt')!.$refs.element as Vm
      await findField('publishedAt').trigger('focusin')
      element.$emit('update:open', false)
      expect(events).toEqual([])
      element.$emit('update:modelValue', new CalendarDate(2026, 5, 15))
      await settle()
      element.$emit('update:open', false)
      await settle()
      expect(events.map(([event]) => event)).toEqual(['input', 'change'])
    })
  })
})
