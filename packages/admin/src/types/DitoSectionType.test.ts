import { vi } from 'vitest'
import { toRaw } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { hyphenate, html } from '@ditojs/utils'
import { setupView } from '../utils/schema/setup.ts'
import { mountSchema, mountForm, enterValue, type Vm } from '../test/mount.ts'
import DitoSectionType from './DitoSectionType.vue'
import type { SchemaContext } from '../../types/index.d.ts'
import type { Api, Data } from '../utils/types.ts'

describe('DitoSectionType', () => {
  it('renders its components with the data of the parent', async () => {
    const { findField, findContainer, data } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            fields: {
              title: { type: 'text' },
              pages: { type: 'number' }
            }
          }
        }
      },
      data: { title: 'Emma', pages: 474 }
    })
    const section = findField('details')
    // The section displays its label in the header of its schema, instead of
    // the label of its container:
    expect(section.find('.dito-schema-header').text()).toBe('Details')
    const container = findContainer('details')
    expect(container.find(':scope > .dito-label').exists()).toBe(false)
    expect(container.text().match(/Details/g)).toHaveLength(1)
    const title = section.find<HTMLInputElement>('input[name="title"]')
    expect(title.element.value).toBe('Emma')
    await title.setValue('Persuasion')
    expect(data.title).toBe('Persuasion')
    expect('details' in data).toBe(false)
  })

  it('displays its label in its container with a compact form', async () => {
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          dimensions: {
            type: 'section',
            label: 'Dimensions',
            nested: true,
            form: {
              type: 'form',
              compact: true,
              fields: { width: { type: 'number' } }
            }
          }
        }
      },
      data: { dimensions: { width: 12 } }
    })
    // Compact schemas don't display labels in their header, see
    // `DitoSchemaInlined`, so the container displays it:
    const container = findContainer('dimensions')
    expect(container.find(':scope > .dito-label').text()).toBe('Dimensions')
    expect(container.text().match(/Dimensions/g)).toHaveLength(1)
  })

  it('holds its data in an object with `nested`', async () => {
    const { findField, data, submit } = await mountForm({
      schema: {
        fields: {
          dimensions: {
            type: 'section',
            nested: true,
            fields: {
              width: { type: 'number' },
              height: { type: 'number', default: 20 }
            }
          }
        }
      },
      data: { dimensions: null },
      request: ({ data }) => ({ data })
    })
    expect(data.dimensions).toEqual({ width: null, height: 20 })
    await findField('dimensions')
      .find('input[name="dimensions/width"]')
      .setValue('12')
    expect(await submit()).toMatchObject({
      dimensions: { width: 12, height: 20 }
    })
  })

  it(`has no value with \`default: undefined\` without \`nested\``, async () => {
    const { wrapper, data } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            default: undefined,
            fields: { title: { type: 'text' } }
          }
        }
      }
    })
    const section = wrapper.findComponent(DitoSectionType)
    expect((section.vm as Vm).value).toBe(undefined)
    expect('details' in data).toBe(false)
  })

  it('borders its content below its label', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            fields: { title: { type: 'text' } }
          },
          extras: {
            type: 'section',
            fields: { pages: { type: 'number' } }
          }
        }
      }
    })
    const isBordered = (name: string) =>
      findField(name).find('.dito-schema').classes('dito-schema--bordered')
    expect(isBordered('details')).toBe(true)
    expect(isBordered('extras')).toBe(false)
  })

  it('marks itself as a region with its label', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            fields: { title: { type: 'text' } }
          }
        }
      }
    })
    const section = findField('details')
    expect(section.attributes('role')).toBe('region')
    expect(section.attributes('aria-label')).toBe('Details')
  })

  it('labels its region with the text of `html` labels', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: html`<b>Details</b> &amp; notes`,
            fields: { title: { type: 'text' } }
          }
        }
      }
    })
    expect(findField('details').attributes('aria-label')).toBe(
      'Details & notes'
    )
  })

  it('toggles collapsed sections when their label is clicked', async () => {
    const onToggle = vi.fn()
    const { findField, findContainer } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            collapsible: true,
            collapsed: true,
            onToggle,
            fields: { title: { type: 'text' } }
          }
        }
      },
      data: { title: 'Emma' }
    })
    const section = findField('details')
    expect(section.find('input').exists()).toBe(false)
    const toggle = async () => {
      await findContainer('details')
        .find('.dito-schema-header .dito-label')
        .trigger('click')
      await flushPromises()
    }
    await toggle()
    expect(findField('details').find('input').exists()).toBe(true)
    await toggle()
    expect(onToggle.mock.calls.map(([{ collapsed }]) => collapsed)).toEqual([
      false,
      true
    ])
  })

  it('fires its own handlers for the events of its components', async () => {
    const onInitialize = vi.fn()
    const onChange = vi.fn()
    const onClick = vi.fn()
    const onOuterChange = vi.fn()
    const { findField } = await mountForm({
      schema: {
        onChange: onOuterChange,
        fields: {
          details: {
            type: 'section',
            onInitialize,
            onChange,
            onClick,
            fields: {
              title: { type: 'text' },
              check: { type: 'button', label: 'Check' }
            }
          }
        }
      },
      data: { title: 'Emma' }
    })
    expect(onInitialize).toHaveBeenCalledOnce()
    await enterValue(findField('details').find('input'), 'Persuasion')
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange.mock.calls[0][0].dataPath).toBe('title')
    // Change events bubble on to the schemas above:
    expect(onOuterChange).toHaveBeenCalledOnce()
    await findField('details').find('button').trigger('click')
    await flushPromises()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('renders components conditionally with `if`', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: {
        fields: {
          isSeries: { type: 'checkbox' },
          series: {
            type: 'section',
            if: ({ item }: SchemaContext) => item.isSeries,
            fields: { volume: { type: 'number' } }
          }
        }
      },
      data: { isSeries: false }
    })
    expect(findField('series').exists()).toBe(false)
    data.isSeries = true
    await settle()
    expect(findField('series').find('input[name="volume"]').exists()).toBe(
      true
    )
  })

  it('disables all components inside it, also in nested sections', async () => {
    const { wrapper, settle } = await mountSchema({
      schema: {
        fields: {
          isLocked: { type: 'checkbox' },
          details: {
            type: 'section',
            disabled: ({ item }: SchemaContext) => item.isLocked,
            fields: {
              title: { type: 'text' },
              isRead: { type: 'checkbox' },
              format: { type: 'select', options: ['hardcover', 'e-book'] },
              publish: { type: 'button', text: 'Publish' },
              dimensions: {
                type: 'section',
                nested: true,
                fields: { width: { type: 'number' } }
              }
            }
          }
        }
      },
      data: { isLocked: true }
    })
    const getDisabled = () =>
      wrapper
        .findAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
          '.dito-section :is(input, select, button)'
        )
        .map(({ element }) => [element.name || element.id, element.disabled])
    expect(getDisabled()).toEqual([
      ['title', true],
      ['isRead', true],
      ['format', true],
      ['details/publish', true],
      ['dimensions/width', true]
    ])
    await wrapper.find('input[name="isLocked"]').setValue(false)
    await settle()
    expect(getDisabled()).toEqual([
      ['title', false],
      ['isRead', false],
      ['format', false],
      ['details/publish', false],
      ['dimensions/width', false]
    ])
  })

  it('reveals the components with errors in collapsed sections', async () => {
    const { findField, submit, getErrors } = await mountForm({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            collapsible: true,
            collapsed: true,
            fields: { title: { type: 'text', required: true } }
          }
        }
      },
      data: { title: '' },
      request: ({ data }) => ({ data })
    })
    expect(findField('details').find('input').exists()).toBe(false)
    expect(await submit()).toBe(null)
    expect(findField('details').find('input').exists()).toBe(true)
    expect(getErrors('title')).toEqual(['The Title field is required.'])
    // The field is focused once the opening transition has measured it:
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        findField('details').find('input').element
      )
    )
  })

  it('marks collapsed sections that hold errors', async () => {
    const { findField, findContainer, submit, data } = await mountForm({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            collapsible: true,
            fields: { title: { type: 'text', required: true } }
          }
        }
      },
      data: { title: '' },
      request: ({ data }) => ({ data })
    })
    expect(await submit()).toBe(null)
    await findContainer('details')
      .find('.dito-schema-header .dito-label')
      .trigger('click')
    await flushPromises()
    // The collapsed section keeps its content with the errors hidden, which
    // marks its label:
    const section = findField('details')
    const content = () => section.find('.dito-schema-content')
    expect(section.classes()).not.toContain('dito-schema--open')
    // Once the closing transition is done:
    await vi.waitFor(() => expect(content().isVisible()).toBe(false))
    expect(content().find('.dito-container--has-errors').exists()).toBe(true)
    data.title = 'Emma'
    expect(await submit()).not.toBe(null)
    expect(content().exists()).toBe(false)
  })

  it('reveals the components with errors in sections of list items', async () => {
    const { findField, submit, getErrors } = await mountForm({
      schema: {
        fields: {
          chapters: {
            type: 'list',
            inlined: true,
            form: {
              type: 'form',
              fields: {
                details: {
                  type: 'section',
                  label: 'Details',
                  collapsible: true,
                  collapsed: true,
                  fields: { title: { type: 'text', required: true } }
                }
              }
            }
          }
        }
      },
      data: { chapters: [{ title: '' }] },
      request: ({ data }) => ({ data })
    })
    const findInput = () => findField('chapters').find('input[name$="title"]')
    expect(findInput().exists()).toBe(false)
    expect(await submit()).toBe(null)
    expect(findInput().exists()).toBe(true)
    expect(getErrors('chapters/0/title')).toEqual([
      'The Title field is required.'
    ])
  })

  it('shares the width of its container with its components', async () => {
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            width: '1/2',
            fields: {
              title: { type: 'text', width: '1/4' },
              subtitle: { type: 'text', width: '1/2' }
            }
          }
        }
      },
      data: { title: 'Emma', subtitle: 'A Novel' }
    })
    // Components that take a quarter of the page or less double their width
    // on narrow pages:
    const getMobileBasis = (name: string) =>
      (findContainer(name).element as HTMLElement).style.getPropertyValue(
        '--basis-mobile'
      )
    expect(getMobileBasis('title')).toBe('50%')
    expect(getMobileBasis('subtitle')).toBe('100%')
  })

  it('passes the items of its data to `fields()`', async () => {
    const contexts: Data[] = []
    const { data } = await mountForm({
      schema: {
        fields: {
          publisher: {
            type: 'object',
            inlined: true,
            form: {
              type: 'form',
              fields: {
                address: {
                  type: 'section',
                  fields: ({ item, parentItem }: SchemaContext) => {
                    contexts.push({ item, parentItem })
                    return { city: { type: 'text' } }
                  }
                }
              }
            }
          }
        }
      },
      data: { title: 'Emma', publisher: { city: 'London' } }
    })
    // The data model's walks create the components before rendering does:
    expect(contexts).toHaveLength(1)
    expect(toRaw(contexts[0].item)).toBe(toRaw(data.publisher))
    expect(toRaw(contexts[0].parentItem)).toBe(toRaw(data))
  })

  it.each([
    ['tabs', { tabs: { main: { type: 'tab', fields: {} } } }],
    ['collapsible', { collapsible: true }],
    ['clipboard', { clipboard: true }]
  ])('rejects `%s` together with `component`', async (key, options) => {
    const schema = {
      type: 'view',
      fields: {
        details: {
          type: 'section',
          component: { render: () => null },
          fields: { title: { type: 'text' } },
          ...options
        }
      }
    }
    await expect(
      setupView(
        { defaults: {}, normalizePath: hyphenate } as Api,
        schema,
        'books'
      )
    ).rejects.toThrow(
      `Unsupported '${key}' in sections with 'component': 'details'.`
    )
  })
})
