import { vi } from 'vitest'
import { h, ref, defineComponent } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { defineType } from '../index.ts'
import { mountSchema, mountForm, openInfo } from '../test/mount.ts'
import type { SchemaContext } from '../schema/index.ts'
import type { Schema } from '../utils/types.ts'
import DitoErrors from './DitoErrors.vue'
import DitoSchemaField from './DitoSchemaField.vue'

// Mounts a view with a text field for each width in `widths`, named by index,
// and returns the styles and classes of their containers.
async function mountWidths(
  widths: (string | number | null)[],
  schema: Schema = {}
) {
  const { findContainer } = await mountSchema({
    schema: {
      fields: Object.fromEntries(
        widths.map((width, index) => [
          `field${index}`,
          { type: 'text', width, ...schema }
        ])
      )
    }
  })
  return widths.map((width, index) => {
    const { element } = findContainer(`field${index}`)
    const { style } = element as HTMLElement
    return {
      grow: style.getPropertyValue('--grow'),
      shrink: style.getPropertyValue('--shrink'),
      basis: style.getPropertyValue('--basis'),
      classes: [...element.classList]
    }
  })
}

// Defines the type `counted`, whose component counts its updates.
function defineCountedType() {
  const counter = { updates: 0 }
  defineType({
    type: 'counted',
    component: {
      emits: ['update:modelValue', 'change'],

      props: {
        schema: { type: Object, required: true },
        context: { type: Object, required: true },
        modelValue: { type: String, default: null }
      },

      updated() {
        counter.updates++
      },

      render() {
        return h('span', this.modelValue)
      }
    }
  })
  return counter
}

describe('DitoContainer', () => {
  it('evaluates its schema values with the value that the type displays', async () => {
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          title: {
            type: 'text',
            formatValue: ({ value }: SchemaContext) => value.toUpperCase(),
            label: ({ value, name, item }: SchemaContext) =>
              `${name} of ${item.id}: ${value}`
          }
        }
      },
      data: { id: 1, title: 'emma' }
    })
    expect(findContainer('title').find('.dito-label').text()).toBe(
      'title of 1: EMMA'
    )
  })

  it('marks the labels of required fields', async () => {
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          title: { type: 'text', label: 'Title', required: true },
          subtitle: { type: 'text', label: 'Subtitle' },
          isbn: {
            type: 'text',
            label: 'ISBN',
            required: ({ item }: SchemaContext) => item.printed
          },
          url: {
            type: 'url',
            label: 'URL',
            required: ({ item }: SchemaContext) => !item.printed
          },
          tags: {
            type: 'checkboxes',
            label: 'Tags',
            options: ['a', 'b'],
            required: true
          }
        }
      },
      data: {
        title: '',
        subtitle: '',
        isbn: '',
        url: '',
        tags: [],
        printed: true
      }
    })
    const isMarked = (name: string) =>
      findContainer(name).find('.dito-label--required').exists()
    expect(isMarked('title')).toBe(true)
    expect(isMarked('subtitle')).toBe(false)
    expect(isMarked('isbn')).toBe(true)
    expect(isMarked('url')).toBe(false)
    expect(isMarked('tags')).toBe(true)
  })

  it('sizes containers by numbers, percentages and fractions', async () => {
    const [number, percentage, fraction] = await mountWidths([
      0.5,
      '25%',
      '1/3'
    ])
    expect(number.basis).toBe('50%')
    expect(percentage.basis).toBe('25%')
    expect(fraction.basis).toBe(`${1 / 3 * 100}%`)
  })

  it('passes widths in native units on as they are', async () => {
    const [pixels, calc] = await mountWidths(['200px', 'calc(50% - 8px)'])
    expect(pixels.basis).toBe('200px')
    expect(calc.basis).toBe('calc(50% - 8px)')
  })

  it('grows and shrinks containers with width operators', async () => {
    const [grow, shrink, fill, auto] = await mountWidths([
      '>50%',
      '<50%',
      'fill',
      '>auto'
    ])
    expect(grow).toMatchObject({ grow: '1', shrink: '0', basis: '50%' })
    expect(shrink).toMatchObject({ grow: '0', shrink: '1', basis: '50%' })
    expect(fill).toMatchObject({ grow: '1', shrink: '0', basis: 'auto' })
    expect(auto).toMatchObject({ grow: '1', shrink: '0', basis: 'auto' })
  })

  it('aligns containers vertically in their line', async () => {
    const aligns = ['top', 'center', 'bottom', 'middle']
    const { findContainer } = await mountSchema({
      schema: {
        fields: Object.fromEntries(
          aligns.map(align => [align, { type: 'text', width: '1/4', align }])
        )
      }
    })
    const getAlignClasses = (align: string) =>
      findContainer(align)
        .classes()
        .filter(name => name.startsWith('dito-container--align-'))
    expect(getAlignClasses('top')).toEqual(['dito-container--align-top'])
    expect(getAlignClasses('center')).toEqual(['dito-container--align-center'])
    expect(getAlignClasses('bottom')).toEqual(['dito-container--align-bottom'])
    // Unknown values are ignored, as unknown widths are:
    expect(getAlignClasses('middle')).toEqual([])
  })

  it('replaces labels with the label of their container', async () => {
    const { wrapper } = await mountSchema({
      schema: {
        fields: {
          heading: { type: 'label', label: 'Contents' },
          note: { type: 'label' }
        }
      },
      data: { heading: 'Ignored', note: 'Draft' }
    })
    expect(
      wrapper.findAll('.dito-container').map(container => container.text())
    ).toEqual(['Contents', 'Draft'])
  })

  it('only mounts the errors of fields that have errors', async () => {
    const { wrapper, submit } = await mountForm({
      schema: {
        fields: {
          title: { type: 'text', required: true },
          subtitle: { type: 'text' }
        }
      },
      data: { title: '' },
      request: ({ data }) => ({ data })
    })
    expect(wrapper.findAllComponents(DitoErrors)).toHaveLength(0)
    expect(await submit()).toBe(null)
    expect(wrapper.findAllComponents(DitoErrors)).toHaveLength(1)
  })

  it('adds the classes of the schema as a string or object', async () => {
    const [string] = await mountWidths([null], { class: 'featured' })
    expect(string.classes).toContain('featured')
    const [object] = await mountWidths([null], {
      class: { featured: true, archived: false }
    })
    expect(object.classes).toContain('featured')
    expect(object.classes).not.toContain('archived')
  })

  it('renders containers without panels only once on mount', async () => {
    const counter = defineCountedType()
    const { findField } = await mountForm({
      schema: {
        fields: {
          title: { type: 'counted' },
          subtitle: { type: 'counted' }
        }
      },
      data: { title: 'Emma', subtitle: 'A Novel' }
    })
    expect(findField('title').text()).toBe('Emma')
    expect(counter.updates).toBe(0)
  })

  it('keeps types without slot content from updating with their container', async () => {
    const counter = defineCountedType()
    const { findContainer, data, settle } = await mountSchema({
      schema: {
        fields: {
          title: {
            type: 'counted',
            label: ({ item }: SchemaContext) => item.heading
          }
        }
      },
      data: { title: 'Emma', heading: 'Title' }
    })
    counter.updates = 0
    data.heading = 'Name'
    await settle()
    expect(findContainer('title').find('.dito-label').text()).toBe('Name')
    expect(counter.updates).toBe(0)
  })

  it('updates the slot content that it passes on to its type', async () => {
    const note = ref('Draft')
    const Slot = defineComponent({
      props: {
        schema: { type: Object, required: true },
        context: { type: Object, required: true }
      },

      render() {
        return h('div', { class: 'slot' }, this.$slots.default?.())
      }
    })
    // The layout passes the note in the slot content that it creates:
    const Layout = {
      props: { schema: Object, context: Object },
      render() {
        const text = note.value
        return h(DitoSchemaField, { name: 'values' }, () => h('em', text))
      }
    }
    const { findField, settle } = await mountSchema({
      schema: {
        fields: {
          row: {
            type: 'section',
            component: Layout,
            fields: { values: { type: 'component', component: Slot } }
          }
        }
      }
    })
    expect(findField('values').find('.slot em').text()).toBe('Draft')
    note.value = 'Final'
    await settle()
    expect(findField('values').find('.slot em').text()).toBe('Final')
  })

  describe('field', () => {
    it('evaluates the value and info once for the container and the type', async () => {
      const formatValue = vi.fn(({ value }: SchemaContext) =>
        value?.toUpperCase()
      )
      const info = vi.fn(({ value }: SchemaContext) => `About ${value}`)
      const { findContainer, dataModel, data, settle } = await mountSchema({
        schema: {
          fields: {
            title: { type: 'text', label: 'Title', formatValue, info }
          }
        },
        data: { title: 'emma' }
      })
      formatValue.mockClear()
      info.mockClear()
      dataModel.set({ data, name: 'title', dataPath: 'title' }, 'persuasion')
      await settle()
      const container = findContainer('title')
      expect(container.find('input').element.value).toBe('PERSUASION')
      expect((await openInfo(container)).textContent).toBe('About PERSUASION')
      expect(formatValue).toHaveBeenCalledOnce()
      expect(info).toHaveBeenCalledOnce()
    })

    it('disables the container with the members of the type', async () => {
      let finish: () => void
      const { findContainer, findField } = await mountSchema({
        schema: {
          fields: {
            send: {
              type: 'button',
              disabled: ({ isRunning }: SchemaContext) => isRunning,
              onClick: () => new Promise<void>(resolve => (finish = resolve))
            }
          }
        }
      })
      const container = findContainer('send')
      expect(container.classes()).not.toContain('dito-container--disabled')
      await findField('send').trigger('click')
      await flushPromises()
      expect(container.classes()).toContain('dito-container--disabled')
      expect(findField('send').attributes('disabled')).toBeDefined()
      finish!()
      await flushPromises()
      expect(container.classes()).not.toContain('dito-container--disabled')
    })

    it('shows the options of the type in its label and info', async () => {
      const { findContainer } = await mountSchema({
        schema: {
          fields: {
            genre: {
              type: 'select',
              options: ['novel', 'poem'],
              label: ({ options }: SchemaContext) =>
                `Genre of ${options?.length}`,
              info: ({ options }: SchemaContext) => options?.join(', ')
            }
          }
        },
        data: { genre: 'novel' }
      })
      const label = findContainer('genre').find('.dito-label')
      expect(label.text()).toContain('Genre of 2')
      expect((await openInfo(label)).textContent).toBe('novel, poem')
    })

    it('opens the info while the mouse is over it, after a delay', async () => {
      const { findContainer } = await mountSchema({
        schema: { fields: { title: { type: 'text', info: 'Help' } } }
      })
      const info = findContainer('title').find('.dito-info')
      const isOpen = () => info.attributes('aria-expanded') === 'true'
      vi.useFakeTimers()
      try {
        // Touches toggle the info with clicks only:
        await info.trigger('pointerenter', { pointerType: 'touch' })
        await vi.advanceTimersByTimeAsync(250)
        expect(isOpen()).toBe(false)
        await info.trigger('pointerenter', { pointerType: 'mouse' })
        await vi.advanceTimersByTimeAsync(200)
        expect(isOpen()).toBe(false)
        await vi.advanceTimersByTimeAsync(50)
        expect(isOpen()).toBe(true)
        await info.trigger('pointerleave', { pointerType: 'mouse' })
        await vi.advanceTimersByTimeAsync(250)
        expect(isOpen()).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('leaves the focus in the field when the mouse opens the info', async () => {
      const { findContainer, findField } = await mountSchema({
        schema: { fields: { title: { type: 'text', info: 'Help' } } }
      })
      const info = findContainer('title').find('.dito-info')
      const input = findField('title').find('input').element
      input.focus()
      vi.useFakeTimers()
      try {
        await info.trigger('pointerenter', { pointerType: 'mouse' })
        await vi.advanceTimersByTimeAsync(250)
        expect(info.attributes('aria-expanded')).toBe('true')
        expect(document.activeElement).toBe(input)
        await info.trigger('pointerleave', { pointerType: 'mouse' })
        await vi.advanceTimersByTimeAsync(250)
        expect(info.attributes('aria-expanded')).toBe('false')
        expect(document.activeElement).toBe(input)
      } finally {
        vi.useRealTimers()
      }
    })

    it('shows one info for fields without a label, in the suffix of inputs', async () => {
      const { findContainer } = await mountSchema({
        schema: {
          fields: {
            isbn: { type: 'text', label: false, info: 'Help' },
            check: { type: 'button', text: 'Check', info: 'Help' }
          }
        }
      })
      const isbn = findContainer('isbn').findAll('.dito-info')
      expect(isbn).toHaveLength(1)
      expect(isbn[0].element.closest('.dito-affixes--suffix')).not.toBe(null)
      const check = findContainer('check').findAll('.dito-info')
      expect(check).toHaveLength(1)
      expect(check[0].element.parentElement!.classList).toContain(
        'dito-container'
      )
    })

    it('removes the members of the type when the type changes', async () => {
      const label = ({ options }: SchemaContext) =>
        options ? 'Choose' : 'Enter'
      const { findContainer, data, settle } = await mountSchema({
        schema: {
          fields: {
            blocks: {
              type: 'list',
              inlined: true,
              forms: {
                choice: {
                  type: 'form',
                  fields: {
                    value: { type: 'select', options: ['a', 'b'], label }
                  }
                },
                entry: {
                  type: 'form',
                  fields: { value: { type: 'text', label } }
                }
              }
            }
          }
        },
        data: { blocks: [{ type: 'choice', value: 'a' }] }
      })
      const getLabel = () =>
        findContainer('blocks/0/value').find('.dito-label').text()
      expect(getLabel()).toBe('Choose')
      data.blocks[0].type = 'entry'
      await settle()
      expect(findContainer('blocks/0/value').find('input').exists()).toBe(true)
      expect(getLabel()).toBe('Enter')
    })

    it('shows the query of lists in their own label', async () => {
      const { getComponent, findContainer } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              resource: { path: 'chapters' },
              paginate: 10,
              label: ({ sourceQuery }: SchemaContext) =>
                `Page ${sourceQuery?.page}`,
              columns: { title: {} }
            }
          }
        },
        data: { title: 'Emma' },
        request: () => ({ data: { results: [], total: 0 } })
      })
      getComponent('chapters')!.listQuery.update({ page: 2 })
      await flushPromises()
      expect(findContainer('chapters').find('.dito-label').text()).toBe(
        'Page 2'
      )
    })
  })
})
