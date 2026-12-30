import { vi, type MockInstance } from 'vitest'
import {
  defineComponent,
  h,
  Transition,
  type ComponentOptions
} from 'vue'
import { html } from '@ditojs/utils'
import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils'
import Sortable, { type SortableEvent } from 'sortablejs'
import { RequestError } from '../utils/request.ts'
import {
  mountSchema,
  mountForm,
  mountAdmin,
  enterValue,
  stubConfirm,
  settle,
  unmountAdmin,
  isForm,
  type Admin,
  type Vm,
  type Request
} from '../test/mount.ts'
import DitoSchema from '../components/DitoSchema.vue'
import DitoSchemaInlined from '../components/DitoSchemaInlined.vue'
import DitoSchemaField from '../components/DitoSchemaField.vue'
import DitoPaneRows from '../components/DitoPaneRows.vue'
import type {
  ButtonSchema,
  RequestMethodResponse,
  SchemaContext
} from '../schema/index.ts'
import type { Data, Schema } from '../utils/types.ts'

const ingredientForm = {
  type: 'form',
  label: 'Ingredient',
  fields: {
    name: { type: 'text', required: true },
    amount: { type: 'number', default: 1 }
  }
}

function createRecipeSchema(ingredients: Schema = {}): Schema {
  return {
    fields: {
      ingredients: {
        type: 'list',
        inlined: true,
        form: ingredientForm,
        ...ingredients
      }
    }
  }
}

// A layout component that places the fields of `names` with `DitoSchemaField`:
function createLayout(...names: string[]) {
  return defineComponent({
    props: {
      schema: { type: Object, required: true },
      context: { type: Object, required: true }
    },

    render() {
      return h(
        'div',
        { 'class': 'layout', 'data-form': this.context.schema.label },
        names.map(name => h(DitoSchemaField, { name }))
      )
    }
  })
}

function getItemNames(field: DOMWrapper<Element>) {
  return field
    .findAll<HTMLInputElement>('input[name$="/name"]')
    .map(input => input.element.value)
}

describe('DitoListType', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('inlined items', () => {
    it('renders the form of each item and edits its values', async () => {
      const { findField, data } = await mountSchema({
        schema: createRecipeSchema(),
        data: {
          ingredients: [
            { name: 'Flour', amount: 500 },
            { name: 'Salt', amount: 5 }
          ]
        }
      })
      const field = findField('ingredients')
      expect(getItemNames(field)).toEqual(['Flour', 'Salt'])
      await field.find('input[name="ingredients/1/amount"]').setValue('8')
      expect(data.ingredients[1].amount).toBe(8)
    })

    it('transitions the height of collapsible items only', async () => {
      const data = { ingredients: [{ name: 'Flour' }, { name: 'Salt' }] }
      const countTransitions = async (schema: Schema) => {
        const { findField } = await mountSchema({ schema, data })
        return findField('ingredients').findAllComponents(Transition).length
      }
      expect(await countTransitions(createRecipeSchema())).toBe(0)
      expect(
        await countTransitions(createRecipeSchema({ collapsible: true }))
      ).toBe(2)
    })

    it('lays out the forms of the items with their component', async () => {
      const { wrapper, data, submit } = await mountForm({
        schema: createRecipeSchema({
          form: { ...ingredientForm, component: createLayout('amount') }
        }),
        data: { ingredients: [{ name: 'Flour', amount: 500 }] },
        request: ({ data }) => ({ data })
      })
      const layout = wrapper.find('.dito-schema-inlined .layout')
      expect(layout.attributes('data-form')).toBe('Ingredient')
      // Only the fields that the layout places render:
      expect(
        wrapper
          .findAll('.dito-schema-inlined input')
          .map(input => input.attributes('name'))
      ).toEqual(['ingredients/0/amount'])
      await enterValue(layout.find('input'), '400')
      expect(data.ingredients[0].amount).toBe(400)
      expect(await submit()).toMatchObject({
        ingredients: [{ name: 'Flour', amount: 400 }]
      })
    })

    it(`doesn't render the fields of other items when adding one`, async () => {
      // Spied on, as Vue doesn't count the renders of components:
      const render: MockInstance = vi.spyOn(
        DitoPaneRows as ComponentOptions,
        'render'
      )
      const { findField } = await mountSchema({
        schema: createRecipeSchema({ creatable: true }),
        data: { ingredients: [{ name: 'Flour' }, { name: 'Salt' }] }
      })
      render.mockClear()
      const field = findField('ingredients')
      await field.find('button.dito-create-button').trigger('click')
      await flushPromises()
      expect(getItemNames(field)).toEqual(['Flour', 'Salt', ''])
      // Only the rows of the new item:
      expect(render).toHaveBeenCalledOnce()
    })

    it('defaults to an empty list', async () => {
      const { data } = await mountSchema({ schema: createRecipeSchema() })
      expect(data.ingredients).toEqual([])
    })

    it('creates items with the defaults of their form', async () => {
      const onChange = vi.fn()
      const { findField, data } = await mountSchema({
        schema: createRecipeSchema({ creatable: true, onChange }),
        data: { ingredients: [] }
      })
      const button = findField('ingredients').find<HTMLButtonElement>(
        'button.dito-create-button'
      )
      // Items of lists without resource are added to the data:
      expect(button.text()).toBe('Add Ingredient')
      await button.trigger('click')
      await flushPromises()
      expect(data.ingredients).toEqual([{ name: null, amount: 1 }])
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
    })

    it('creates items whose sections read the parent item', async () => {
      const { findField, data } = await mountSchema({
        schema: createRecipeSchema({
          creatable: true,
          form: {
            type: 'form',
            label: 'Ingredient',
            fields: {
              details: {
                type: 'section',
                fields: ({ parentItem }: SchemaContext) => ({
                  name: { type: 'text', default: parentItem.title }
                })
              }
            }
          }
        }),
        data: { title: 'Bread', ingredients: [] }
      })
      await findField('ingredients')
        .find('button.dito-create-button')
        .trigger('click')
      await flushPromises()
      expect(data.ingredients).toEqual([{ name: 'Bread' }])
    })

    it('updates the sections of created items with computed values', async () => {
      const { findField, data, settle } = await mountSchema({
        schema: createRecipeSchema({
          creatable: true,
          form: {
            type: 'form',
            label: 'Ingredient',
            fields: {
              kind: { type: 'text', computeValue: () => 'liquid' },
              details: {
                type: 'section',
                fields: ({ item }: SchemaContext) => ({
                  ...(item.kind === 'liquid' && {
                    volume: { type: 'number', default: 1 }
                  })
                })
              }
            }
          }
        }),
        data: { ingredients: [] }
      })
      await findField('ingredients')
        .find('button.dito-create-button')
        .trigger('click')
      await settle()
      expect(data.ingredients).toEqual([{ kind: 'liquid', volume: 1 }])
      expect(
        findField('ingredients')
          .find('input[name="ingredients/0/volume"]')
          .exists()
      ).toBe(true)
    })

    it('loads lists stored as `null` as empty lists', async () => {
      const { findField, data, dataModel } = await mountSchema({
        schema: createRecipeSchema({ creatable: true }),
        data: { ingredients: null }
      })
      expect(data.ingredients).toEqual([])
      expect(dataModel.isEdited).toBe(false)
      await findField('ingredients')
        .find('button.dito-create-button')
        .trigger('click')
      await flushPromises()
      expect(data.ingredients).toEqual([{ name: null, amount: 1 }])
      expect(dataModel.isEdited).toBe(true)
    })

    it('labels the create button with `creatable.label`', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({ creatable: { label: 'New Ingredient' } })
      })
      expect(
        findField('ingredients').find('button.dito-create-button').text()
      ).toBe('New Ingredient')
    })

    it('labels the create button with `creatable()`', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({
          creatable: () => ({ label: 'New Ingredient' })
        })
      })
      expect(
        findField('ingredients').find('button.dito-create-button').text()
      ).toBe('New Ingredient')
    })

    it('disables the create button when its form is disabled', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({
          creatable: true,
          form: { ...ingredientForm, disabled: true }
        })
      })
      const button = findField('ingredients').find<HTMLButtonElement>(
        'button.dito-create-button'
      )
      expect(button.element.disabled).toBe(true)
    })

    it('deletes items after confirmation', async () => {
      const confirm = stubConfirm(false)
      const { findField, data } = await mountSchema({
        schema: createRecipeSchema({ deletable: true }),
        data: {
          ingredients: [{ name: 'Flour' }, { name: 'Salt' }]
        }
      })
      const getDeleteButton = () =>
        findField('ingredients').findAll('.dito-button--remove')[0]
      await getDeleteButton().trigger('click')
      expect(data.ingredients).toHaveLength(2)
      confirm.mockReturnValue(true)
      await getDeleteButton().trigger('click')
      await flushPromises()
      expect(confirm).toHaveBeenLastCalledWith(
        `Do you really want to remove Ingredient 'Flour'?`
      )
      expect(data.ingredients.map(({ name }: Data) => name)).toEqual(['Salt'])
      expect(getItemNames(findField('ingredients'))).toEqual(['Salt'])
    })

    it('displays item labels returned by `itemLabel()`', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({
          itemLabel: ({ item, valueIndex }: SchemaContext) => ({
            text: `${valueIndex! + 1}. ${item.name}`,
            suffix: `${item.amount} g`
          })
        }),
        data: { ingredients: [{ name: 'Flour', amount: 500 }] }
      })
      const label = findField('ingredients').find('.dito-label')
      expect(label.text()).toContain('1. Flour')
      expect(label.text()).toContain('500 g')
    })

    it(`doesn't pass the list's query to \`itemLabel()\``, async () => {
      // Item labels describe the item, also in its form, where no list shows:
      const itemLabel = vi.fn(({ item }) => item.name)
      await mountSchema({
        schema: createRecipeSchema({ itemLabel }),
        data: { ingredients: [{ name: 'Flour' }] }
      })
      expect(itemLabel).toHaveBeenCalled()
      for (const [context] of itemLabel.mock.calls) {
        expect(context.sourceQuery).toBe(null)
      }
    })

    it('updates only the label of the edited item', async () => {
      const itemLabel = vi.fn(({ item }) => item.name)
      const { findField, settle } = await mountSchema({
        schema: createRecipeSchema({ itemLabel }),
        data: { ingredients: [{ name: 'Flour' }, { name: 'Salt' }] }
      })
      itemLabel.mockClear()
      await enterValue(
        findField('ingredients').find('input[name$="0/name"]'),
        'Rye'
      )
      await settle()
      expect(itemLabel.mock.calls.map(([{ item }]) => item.name)).toEqual([
        'Rye'
      ])
      expect(findField('ingredients').find('.dito-label').text()).toContain(
        'Rye'
      )
    })

    it('collapses the items with `collapsed` and opens them on click', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({ collapsible: true, collapsed: true }),
        data: { ingredients: [{ name: 'Flour' }] }
      })
      const field = findField('ingredients')
      expect(getItemNames(field)).toEqual([])
      await field.find('.dito-label').trigger('click')
      await flushPromises()
      expect(getItemNames(findField('ingredients'))).toEqual(['Flour'])
    })

    describe(`collapsible: 'all'`, () => {
      const getToggleAll = (field: DOMWrapper<Element>) =>
        field.find('.dito-chevron--double')

      it('expands and collapses all items, which fire their events', async () => {
        const onToggle = vi.fn()
        const { findField, settle } = await mountSchema({
          schema: createRecipeSchema({
            collapsible: 'all',
            form: { ...ingredientForm, onToggle }
          }),
          data: {
            ingredients: [
              { name: 'Flour' },
              { name: 'Salt' },
              { name: 'Yeast' }
            ]
          }
        })
        const field = findField('ingredients')
        expect(getToggleAll(field).attributes('aria-label')).toBe(
          'Collapse All'
        )
        await getToggleAll(field).trigger('click')
        await settle()
        expect(getItemNames(field)).toEqual([])
        expect(getToggleAll(field).attributes('aria-label')).toBe('Expand All')
        expect(getToggleAll(field).attributes('title')).toBe('Expand All')
        expect(getToggleAll(field).attributes('aria-expanded')).toBe('false')
        expect(
          onToggle.mock.calls.map(([{ item, collapsed }]) => [
            item.name,
            collapsed
          ])
        ).toEqual([
          ['Flour', true],
          ['Salt', true],
          ['Yeast', true]
        ])
        // Expanding one item still leaves the others to expand:
        await field.findAll('.dito-label')[1].trigger('click')
        await settle()
        expect(getToggleAll(field).attributes('aria-label')).toBe('Expand All')
        onToggle.mockClear()
        await getToggleAll(field).trigger('click')
        await settle()
        expect(getItemNames(field)).toEqual(['Flour', 'Salt', 'Yeast'])
        expect(getToggleAll(field).attributes('aria-label')).toBe(
          'Collapse All'
        )
        expect(onToggle.mock.calls.map(([{ item }]) => item.name)).toEqual([
          'Flour',
          'Yeast'
        ])
      })

      it('starts with the items collapsed by `collapsed`', async () => {
        const { findField, settle } = await mountSchema({
          schema: createRecipeSchema({ collapsible: 'all', collapsed: true }),
          data: { ingredients: [{ name: 'Flour' }, { name: 'Salt' }] }
        })
        const field = findField('ingredients')
        expect(getItemNames(field)).toEqual([])
        // `'all'` makes the items collapsible, as `true` does:
        await field.findAll('.dito-label')[0].trigger('click')
        await settle()
        expect(getItemNames(field)).toEqual(['Flour'])
        expect(getToggleAll(field).attributes('aria-label')).toBe('Expand All')
        await getToggleAll(field).trigger('click')
        await settle()
        expect(getItemNames(field)).toEqual(['Flour', 'Salt'])
      })

      it('shows no toggle without items, or with `collapsible: true`', async () => {
        const { findField } = await mountSchema({
          schema: {
            fields: {
              ...createRecipeSchema({ collapsible: 'all' }).fields,
              steps: {
                type: 'list',
                inlined: true,
                collapsible: true,
                form: ingredientForm
              }
            }
          },
          data: { ingredients: [], steps: [{ name: 'Mix' }] }
        })
        expect(getToggleAll(findField('ingredients')).exists()).toBe(false)
        expect(getToggleAll(findField('steps')).exists()).toBe(false)
      })

      const schema = createRecipeSchema({
        label: 'Ingredients',
        collapsible: 'all',
        clipboard: true
      })
      const data = { ingredients: [{ name: 'Flour' }] }

      it('toggles all items by their label, but not by the clipboard', async () => {
        const { findField, findContainer, settle } = await mountSchema({
          schema,
          data
        })
        const label = findContainer('ingredients').find(':scope > .dito-label')
        // The chevron and the text form the toggle, the clipboard follows it:
        const toggle = label.find(':scope > button.dito-label__content')
        expect(getToggleAll(toggle).exists()).toBe(true)
        expect(toggle.attributes()).toMatchObject({
          'title': 'Collapse All',
          'aria-label': 'Collapse All',
          'aria-expanded': 'true'
        })
        await toggle.find('label').trigger('click')
        await settle()
        expect(getItemNames(findField('ingredients'))).toEqual([])
        expect(toggle.attributes('aria-expanded')).toBe('false')
        expect(toggle.attributes('title')).toBe('Expand All')
        const clipboard = label.find(':scope > .dito-label__buttons')
        await clipboard.find('.dito-clipboard').trigger('click')
        await settle()
        expect(getItemNames(findField('ingredients'))).toEqual([])
        await toggle.trigger('click')
        await settle()
        expect(getItemNames(findField('ingredients'))).toEqual(['Flour'])
        // The header stays empty, and hidden:
        expect(
          findField('ingredients').findAll('.dito-list__header > *')
        ).toHaveLength(0)
      })

      it('shows the toggle and clipboard in the header without a label', async () => {
        const { findField, findContainer } = await mountSchema({
          schema: {
            fields: {
              ingredients: { ...schema.fields.ingredients, label: false }
            }
          },
          data
        })
        expect(
          findContainer('ingredients').find(':scope > .dito-label').exists()
        ).toBe(false)
        const header = findField('ingredients').find('.dito-list__header')
        expect(
          header.find(':scope > button.dito-chevron--double').exists()
        ).toBe(true)
        expect(
          header.find(':scope > .dito-label-buttons > .dito-clipboard').exists()
        ).toBe(true)
      })
    })

    it('keeps the state of each item when inserting items', async () => {
      const { wrapper, findField, getComponent, settle } = await mountSchema({
        schema: createRecipeSchema({ collapsible: true, collapsed: true }),
        data: {
          ingredients: [{ name: 'Flour' }, { name: 'Salt' }, { name: 'Yeast' }]
        }
      })
      await findField('ingredients').findAll('.dito-label')[1].trigger('click')
      await settle()
      expect(getItemNames(findField('ingredients'))).toEqual(['Salt'])
      const list = getComponent('ingredients')!
      list.sourceContext.createItem(ingredientForm, null, 1)
      await settle()
      // The inserted item is opened, see `createItem()`, and the others keep
      // their state:
      const getOpenedNames = () =>
        wrapper
          .findAllComponents(DitoSchema)
          .map(({ vm }): Vm => vm)
          .filter(schema => schema.inlined && schema.opened)
          .map(schema => schema.data.name)
          .sort()
      expect(getOpenedNames()).toEqual(['Salt', null])
      expect(getItemNames(findField('ingredients'))).toEqual(['', 'Salt'])
    })

    it('numbers the items by `orderKey` and keeps numbering them', async () => {
      const { findField, data, settle } = await mountSchema({
        schema: createRecipeSchema({
          creatable: true,
          draggable: true,
          orderKey: 'position'
        }),
        data: {
          ingredients: [{ name: 'Flour' }, { name: 'Salt' }]
        }
      })
      expect(data.ingredients).toMatchObject([
        { name: 'Flour', position: 0 },
        { name: 'Salt', position: 1 }
      ])
      Sortable.get(findField('ingredients').find('tbody').element)!.option(
        'onEnd'
      )!({ oldIndex: 0, newIndex: 1 } as SortableEvent)
      await settle()
      expect(data.ingredients).toMatchObject([
        { name: 'Salt', position: 0 },
        { name: 'Flour', position: 1 }
      ])
      expect(getItemNames(findField('ingredients'))).toEqual([
        'Salt',
        'Flour'
      ])
    })
  })

  describe('dragging', () => {
    it('reports changes only for items dropped at new positions', async () => {
      const onChange = vi.fn()
      const { findField, dataModel, settle } = await mountSchema({
        schema: createRecipeSchema({ draggable: true, onChange }),
        data: { ingredients: [{ name: 'Flour' }, { name: 'Salt' }] }
      })
      const sortable = Sortable.get(
        findField('ingredients').find('tbody').element
      )!
      // Dropping an item where it was picked up changes nothing:
      sortable.option('onStart')!({ oldIndex: 0 } as SortableEvent)
      sortable.option('onEnd')!({ oldIndex: 0, newIndex: 0 } as SortableEvent)
      await settle()
      expect(onChange).not.toHaveBeenCalled()
      expect(dataModel.isEdited).toBe(false)
      // Sortable restores its moved element, and the list moves the item:
      sortable.option('onStart')!({ oldIndex: 0 } as SortableEvent)
      sortable.option('onEnd')!({ oldIndex: 0, newIndex: 1 } as SortableEvent)
      await settle()
      expect(onChange).toHaveBeenCalledOnce()
      expect(dataModel.isEdited).toBe(true)
      expect(getItemNames(findField('ingredients'))).toEqual(['Salt', 'Flour'])
    })

    it('uses the fallback of Sortable with `settings.forceDragFallback`', async () => {
      const getForceFallback = async (settings: {
        forceDragFallback?: boolean
      }) => {
        const { findField } = await mountSchema({
          schema: createRecipeSchema({ draggable: true }),
          data: { ingredients: [{ name: 'Flour' }] },
          settings
        })
        const element = findField('ingredients').find('tbody').element
        return Sortable.get(element)!.option('forceFallback')
      }
      expect(await getForceFallback({})).toBe(false)
      expect(await getForceFallback({ forceDragFallback: true })).toBe(true)
    })
  })

  describe('multiple forms', () => {
    const blocksSchema = {
      fields: {
        blocks: {
          type: 'list',
          inlined: true,
          creatable: true,
          forms: {
            heading: {
              type: 'form',
              label: 'Heading',
              fields: { text: { type: 'text' } }
            },
            image: {
              type: 'form',
              label: 'Image',
              fields: { url: { type: 'url' } }
            }
          }
        }
      }
    }

    it('lays out the forms of the types that have a component', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            blocks: {
              ...blocksSchema.fields.blocks,
              forms: {
                ...blocksSchema.fields.blocks.forms,
                heading: {
                  ...blocksSchema.fields.blocks.forms.heading,
                  component: createLayout('text')
                }
              }
            }
          }
        },
        data: {
          blocks: [
            { type: 'image', url: 'https://example.com/a.png' },
            { type: 'heading', text: 'Intro' }
          ]
        }
      })
      const field = findField('blocks')
      expect(
        field.findAll('.layout input').map(input => input.attributes('name'))
      ).toEqual(['blocks/1/text'])
      expect(field.findAll('input').map(input => input.attributes('name')))
        .toEqual(['blocks/0/url', 'blocks/1/text'])
    })

    it('renders the form of the type of each item', async () => {
      const { findField } = await mountSchema({
        schema: blocksSchema,
        data: {
          blocks: [
            { type: 'image', url: 'https://example.com/a.png' },
            { type: 'heading', text: 'Intro' }
          ]
        }
      })
      const inputs = findField('blocks').findAll('input')
      expect(inputs.map(input => input.attributes('name'))).toEqual([
        'blocks/0/url',
        'blocks/1/text'
      ])
    })

    it('creates items of the type chosen in the menu', async () => {
      const { findField, data } = await mountSchema({
        schema: blocksSchema,
        data: { blocks: [] }
      })
      const field = findField('blocks')
      await field.find('button.dito-create-button').trigger('click')
      const items = field.findAll('[role="menuitem"]')
      expect(items.map(item => item.text())).toEqual(['Heading', 'Image'])
      await items[1].trigger('click')
      await flushPromises()
      expect(data.blocks).toEqual([{ type: 'image', url: null }])
    })

    it('inserts items of all forms through the buttons of an item', async () => {
      const { findField, data } = await mountSchema({
        schema: {
          fields: {
            blocks: { ...blocksSchema.fields.blocks, draggable: true }
          }
        },
        data: {
          blocks: [
            { type: 'heading', text: 'Intro' },
            { type: 'heading', text: 'Outro' }
          ]
        }
      })
      const field = findField('blocks')
      const item = field.findAll('.dito-schema-inlined')[1]
      await item.trigger('mouseenter')
      await item.find('button.dito-create-button').trigger('click')
      const items = field.findAll('[role="menuitem"]')
      expect(items.map(item => item.text())).toEqual(['Heading', 'Image'])
      await items[1].trigger('click')
      await flushPromises()
      expect(data.blocks.map(({ type }: Data) => type)).toEqual([
        'heading',
        'image',
        'heading'
      ])
    })

    it('disables the buttons of items whose form disables them', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            blocks: {
              ...blocksSchema.fields.blocks,
              deletable: true,
              forms: {
                ...blocksSchema.fields.blocks.forms,
                image: {
                  ...blocksSchema.fields.blocks.forms.image,
                  deletable: false
                }
              }
            }
          }
        },
        data: {
          blocks: [
            { type: 'heading', text: 'Intro' },
            { type: 'image', url: 'https://example.com/a.png' }
          ]
        }
      })
      const buttons = findField('blocks').findAll<HTMLButtonElement>(
        '.dito-button--remove'
      )
      expect(buttons.map(button => button.element.disabled)).toEqual([
        false,
        true
      ])
    })
  })

  describe(`items that aren't inlined`, () => {
    async function getItemTexts(ingredients: Schema) {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            ingredients: { type: 'list', form: ingredientForm, ...ingredients }
          }
        },
        data: {
          ingredients: [
            { name: 'Flour', amount: 500 },
            { name: 'Salt', amount: 5 }
          ]
        }
      })
      return findField('ingredients')
        .findAll('tbody td')
        .map(cell => cell.text())
    }

    it('renders the items with their `component`', async () => {
      const texts = await getItemTexts({
        component: {
          props: { modelValue: { type: Object, required: true } },

          render() {
            return h('em', `${this.modelValue.amount} g`)
          }
        }
      })
      expect(texts).toEqual(['500 g', '5 g'])
    })

    it('renders the items with `render()`', async () => {
      const texts = await getItemTexts({
        render: ({ item, valueIndex }: SchemaContext) =>
          `${valueIndex! + 1}: ${item.name}`
      })
      expect(texts).toEqual(['1: Flour', '2: Salt'])
    })

    it('shows strings of `render()` as text, and `html` as HTML', async () => {
      const texts = await getItemTexts({
        render: ({ item }: SchemaContext) =>
          item.name === 'Flour'
            ? `<img src=x onerror="alert(1)">${item.name}`
            : html`<b>${item.name}</b> &amp; ${'<i>'}`
      })
      expect(texts).toEqual([
        '<img src=x onerror="alert(1)">Flour',
        'Salt & <i>'
      ])
    })

    it('renders the items with their label', async () => {
      const texts = await getItemTexts({})
      expect(texts).toEqual(['Flour', 'Salt'])
    })

    it('shows loaded dates in their label as their type formats them', async () => {
      const { findField } = await mountForm({
        schema: {
          fields: {
            milestones: {
              type: 'list',
              itemLabel: 'due',
              form: {
                type: 'form',
                fields: { due: { type: 'date' } }
              }
            }
          }
        },
        data: { milestones: [{ due: '2026-06-01' }] }
      })
      expect(findField('milestones').find('tbody td').text()).toBe(
        'June 1, 2026'
      )
    })
  })

  describe('list buttons', () => {
    const importButton: ButtonSchema = { type: 'button', label: 'Import' }

    it('disables the custom buttons while the list is disabled', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({
          disabled: true,
          buttons: { import: importButton }
        }),
        data: { ingredients: [] }
      })
      const container = findField('ingredients').find(
        '.dito-buttons__container'
      )
      expect(container.classes()).toContain('dito-container--disabled')
    })

    it('passes the list data to the buttons in single views', async () => {
      const contextItems: unknown[] = []
      const button = {
        ...importButton,
        disabled: ({ item }: SchemaContext) => {
          contextItems.push(item)
          return false
        }
      }
      const items = [{ id: 1, name: 'Flour' }]
      const admin = await mountAdmin({
        views: {
          ingredients: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'ingredients' },
              buttons: { import: button }
            }
          }
        },
        request: () => ({ data: items })
      })
      await admin.navigate('/ingredients')
      expect(contextItems.length).toBeGreaterThan(0)
      // Buttons of single views act on the list data, e.g. to store its order:
      expect(contextItems.at(-1)).toEqual(items)
    })
  })

  describe('list buttons with resources', () => {
    it('notify the server errors of the items', async () => {
      const { admin, findField, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              resource: { path: 'chapters' },
              columns: { title: {} },
              buttons: {
                saveOrder: {
                  type: 'submit',
                  label: 'Save Order',
                  resource: { path: 'order', method: 'post' }
                }
              }
            }
          }
        },
        data: { title: 'Emma' },
        request: ({ method = 'get', url }) => {
          if (method === 'get') {
            return url === '/items/1/chapters'
              ? { data: [{ id: 1, title: 'One' }] }
              : { data: { id: 1, title: 'Emma' } }
          }
          throw Object.assign(new Error('Validation failed'), {
            response: {
              status: 400,
              data: {
                type: 'ValidationError',
                errors: { '0/title': [{ message: 'is taken' }] }
              }
            }
          })
        }
      })
      const notify = vi.spyOn(admin.context, 'notify')
      await findField('chapters')
        .find('.dito-buttons button[type="submit"]')
        .trigger('click')
      await settle()
      // The items of lists with resources are edited in their own forms:
      expect(notify).toHaveBeenCalledExactlyOnceWith({
        type: 'error',
        title: 'Validation Errors',
        text: 'The field Title is taken'
      })
      notify.mockRestore()
    })

    it('clear the errors of the list once they succeed', async () => {
      let isValid = false
      const { findField, getErrors, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              form: {
                type: 'form',
                fields: { title: { type: 'text' } }
              },
              buttons: {
                saveTitles: {
                  type: 'submit',
                  resource: { path: 'titles', method: 'post' }
                }
              }
            }
          }
        },
        data: { chapters: [{ title: 'One' }] },
        request: () => {
          if (isValid) {
            return { data: null }
          }
          throw Object.assign(new Error('Validation failed'), {
            response: {
              status: 400,
              data: {
                type: 'ValidationError',
                errors: { '0/title': [{ message: 'is taken' }] }
              }
            }
          })
        }
      })
      const button = findField('chapters').find(
        '.dito-buttons button[type="submit"]'
      )
      await button.trigger('click')
      await settle()
      expect(getErrors('chapters/0/title')).toEqual([
        'The Title field is taken.'
      ])
      isValid = true
      await button.trigger('click')
      await settle()
      expect(getErrors('chapters/0/title')).toEqual([])
    })
  })

  describe('primitive values', () => {
    it('edits primitive values through `wrapPrimitives`', async () => {
      const { findField, data } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              creatable: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: { tag: { type: 'text' } }
              }
            }
          }
        },
        data: { tags: ['classic', 'novel'] }
      })
      const inputs = findField('tags').findAll('input')
      expect(inputs.map(input => input.element.value)).toEqual([
        'classic',
        'novel'
      ])
      await enterValue(inputs[1], 'romance')
      expect(data.tags).toEqual(['classic', 'romance'])
    })

    it('moves primitive values of `wrapPrimitives`', async () => {
      const { findField, data, settle } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              draggable: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: { tag: { type: 'text' } }
              }
            }
          }
        },
        data: { tags: ['classic', 'novel'] }
      })
      const item = findField('tags').find('.dito-schema-inlined')
      await item.trigger('mouseenter')
      await item
        .find('.dito-button--drag')
        .trigger('keydown', { key: 'ArrowDown', altKey: true })
      await settle()
      expect(data.tags).toEqual(['novel', 'classic'])
      const inputs = findField('tags').findAll('input')
      expect(inputs.map(input => input.element.value)).toEqual([
        'novel',
        'classic'
      ])
    })

    it('gives only the component of the value the data path of the item', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: {
                  tag: { type: 'text' },
                  note: { type: 'text' }
                }
              }
            }
          }
        },
        data: { tags: ['classic'] }
      })
      expect(getComponent('tags/0')!.schema.name).toBe('tag')
      expect(getComponent('tags/0/note')!.schema.name).toBe('note')
    })

    it('keeps the errors of the other values when one is edited', async () => {
      const { findField, data, dataModel } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: { tag: { type: 'text' } }
              }
            }
          }
        },
        data: { tags: ['classic', 'novel'] }
      })
      const errors = [{ message: 'is unknown' }]
      dataModel.errors.replace({ 'tags/0': errors }, { server: true })
      await enterValue(findField('tags').findAll('input')[1], 'romance')
      expect(data.tags).toEqual(['classic', 'romance'])
      expect(dataModel.errors.get('tags/0')).toEqual(errors)
    })

    it('creates the first primitive value of lists that are `null`', async () => {
      const { findField, data, dataModel } = await mountSchema({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              creatable: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: { tag: { type: 'text' } }
              }
            }
          }
        },
        data: { tags: null }
      })
      await findField('tags')
        .find('button.dito-create-button')
        .trigger('click')
      await flushPromises()
      await enterValue(findField('tags').find('input'), 'classic')
      expect(data.tags).toEqual(['classic'])
      expect(dataModel.isEdited).toBe(true)
    })

    it('renders wrapped primitive values of loaded data with stores', async () => {
      // Rendering the items without their stores throws, which Vue only logs:
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { findField } = await mountForm({
        schema: {
          fields: {
            tags: {
              type: 'list',
              inlined: true,
              wrapPrimitives: 'tag',
              form: {
                type: 'form',
                fields: { tag: { type: 'text' } }
              }
            }
          }
        },
        data: { tags: ['classic', 'novel'] }
      })
      const stores = findField('tags')
        .findAllComponents(DitoSchemaInlined)
        .map((schema: VueWrapper<InstanceType<typeof DitoSchemaInlined>>) =>
          schema.props('store')
        )
      expect(stores).toHaveLength(2)
      expect(stores).not.toContain(null)
      expect(error).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
      error.mockRestore()
      warn.mockRestore()
    })
  })

  describe('primitive values in routed forms', () => {
    const tagsSchema = {
      fields: {
        tags: {
          type: 'list',
          editable: true,
          creatable: true,
          wrapPrimitives: 'tag',
          columns: { tag: {} },
          form: {
            type: 'form',
            fields: { tag: { type: 'text', required: true } }
          }
        }
      }
    }

    // Opens the form at `path`, enters `tag` and applies it:
    async function applyTagForm(admin: Admin, path: string, tag: string) {
      await admin.navigate(path)
      const form = admin.getRouteComponent(isForm)!
      await settle(form)
      const element = new DOMWrapper(form.$el)
      await enterValue(
        element.find<HTMLInputElement>('input[name$="tag"]'),
        tag
      )
      await settle(form)
      await element
        .find('.dito-buttons--main button[type="submit"]')
        .trigger('click')
      await settle(form)
      return form
    }

    it('edit the wrapped value and write it back at its index', async () => {
      const { admin, data, routeComponent } = await mountForm({
        schema: tagsSchema,
        data: { tags: ['classic', 'novel'] }
      })
      const tags = data.tags
      await admin.navigate('/items/1/tags/1')
      const form = admin.getRouteComponent(isForm)!
      await settle(form)
      expect(form.data).toEqual({ tag: 'novel' })
      await applyTagForm(admin, '/items/1/tags/1', 'romance')
      expect(data.tags).toBe(tags)
      expect(data.tags).toEqual(['classic', 'romance'])
      expect(routeComponent.routeContext.isDirty).toBe(true)
    })

    it('create values unwrapped', async () => {
      const { admin, data } = await mountForm({
        schema: tagsSchema,
        data: { tags: ['classic'] }
      })
      await applyTagForm(admin, '/items/1/tags/create', 'romance')
      expect(data.tags).toEqual(['classic', 'romance'])
    })

    it('take over the errors of their value', async () => {
      const { admin, dataModel } = await mountForm({
        schema: tagsSchema,
        data: { tags: ['classic'] }
      })
      const errors = [{ message: 'is unknown' }]
      dataModel.errors.replace({ 'tags/0': errors }, { server: true })
      await admin.navigate('/items/1/tags/0')
      const form = admin.getRouteComponent(isForm)!
      await settle(form)
      expect(form.dataContext.model.errors.get('tags/0/tag')).toEqual(errors)
      expect(new DOMWrapper(form.$el).find('.dito-errors').text()).toContain(
        'is unknown'
      )
    })
  })

  describe('nested forms', () => {
    const chaptersSchema = {
      fields: {
        chapters: {
          type: 'list',
          editable: true,
          creatable: true,
          itemLabel: 'title',
          form: {
            type: 'form',
            label: 'Chapter',
            fields: { title: { type: 'text' } }
          }
        }
      }
    }

    it('adds the query of `creatable()` to the create route', async () => {
      const { admin, findField, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              ...chaptersSchema.fields.chapters,
              creatable: () => ({ query: () => ({ part: '2' }) })
            }
          }
        },
        data: { chapters: [] }
      })
      await findField('chapters')
        .find('button.dito-create-button')
        .trigger('click')
      await settle()
      expect(admin.router.currentRoute.value.path).toBe(
        '/items/1/chapters/create'
      )
      expect(admin.router.currentRoute.value.query).toEqual({ part: '2' })
    })

    it('edits items in nested forms and applies the changes', async () => {
      const { admin, findField, data, settle } = await mountForm({
        schema: chaptersSchema,
        data: { chapters: [{ title: 'Prologue' }, { title: 'Arrival' }] }
      })
      const field = findField('chapters')
      expect(field.findAll('tbody tr').map(row => row.text())).toEqual([
        'Prologue',
        'Arrival'
      ])
      await field.findAll('a.dito-button--edit')[1].trigger('click')
      await settle()
      expect(admin.router.currentRoute.value.path).toBe('/items/1/chapters/1')
      const chapterForm = admin.getRouteComponent(isForm)!
      expect(chapterForm.routeContext.isTransient).toBe(true)
      const input = admin.wrapper.find<HTMLInputElement>(
        'input[name="chapters/1/title"]'
      )
      await enterValue(input, 'Departure')
      // Nested forms edit a copy of the item until the changes are applied:
      expect(data.chapters[1].title).toBe('Arrival')
      await admin.wrapper
        .find('.dito-buttons--main button[type="submit"]')
        .trigger('click')
      await settle()
      expect(data.chapters[1].title).toBe('Departure')
      expect(admin.router.currentRoute.value.path).toBe('/items/1')
    })

    it('keep the form of an item open when removing an earlier one', async () => {
      const { admin, findField, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              ...chaptersSchema.fields.chapters,
              deletable: true,
              form: {
                ...chaptersSchema.fields.chapters.form,
                nested: true
              }
            }
          }
        },
        data: {
          chapters: [
            { title: 'Prologue' },
            { title: 'Arrival' },
            { title: 'Exit' }
          ]
        }
      })
      await admin.navigate('/items/1/chapters/1')
      await settle()
      const chapterForm = admin.getRouteComponent(isForm)!
      await enterValue(
        admin.wrapper.find('input[name="chapters/1/title"]'),
        'Departure'
      )
      await settle()
      stubConfirm(true)
      await findField('chapters').find('.dito-button--remove').trigger('click')
      await settle()
      // The form keeps editing its item, and follows it to its new index:
      expect(chapterForm.data.title).toBe('Departure')
      expect(admin.router.currentRoute.value.path).toBe('/items/1/chapters/0')
    })

    it('close the form of an item when removing it', async () => {
      const { admin, findField, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              ...chaptersSchema.fields.chapters,
              deletable: true,
              form: {
                ...chaptersSchema.fields.chapters.form,
                nested: true
              }
            }
          }
        },
        data: { chapters: [{ title: 'Prologue' }, { title: 'Arrival' }] }
      })
      await admin.navigate('/items/1/chapters/0')
      await settle()
      stubConfirm(true)
      await findField('chapters').find('.dito-button--remove').trigger('click')
      await settle()
      expect(admin.router.currentRoute.value.path).toBe('/items/1')
    })
  })

  describe('item uids', () => {
    it('keeps the uids of items that nested forms apply', async () => {
      const { admin, findField, data, getComponent, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              editable: true,
              itemLabel: 'title',
              form: {
                type: 'form',
                fields: { title: { type: 'text' } }
              }
            }
          }
        },
        data: { chapters: [{ title: 'Prologue' }] }
      })
      const list = getComponent('chapters')!
      const uid = list.getItemUid(list.schema, data.chapters[0])
      const store = list.getItemStore(data.chapters[0])
      await findField('chapters').find('a.dito-button--edit').trigger('click')
      await settle()
      await admin.wrapper
        .find('.dito-buttons--main button[type="submit"]')
        .trigger('click')
      await settle()
      const [chapter] = data.chapters
      expect(list.getItemUid(list.schema, chapter)).toBe(uid)
      expect(list.getItemStore(chapter)).toBe(store)
    })

    it('keeps the uids of nested items that nested forms remove', async () => {
      const { admin, findField, data, getComponent, settle } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              editable: true,
              itemLabel: 'title',
              form: {
                type: 'form',
                fields: {
                  sections: {
                    type: 'list',
                    deletable: true,
                    itemLabel: 'title',
                    form: ingredientForm
                  }
                }
              }
            }
          }
        },
        data: {
          chapters: [
            { title: 'Prologue', sections: [{ name: 'One' }, { name: 'Two' }] }
          ]
        }
      })
      const list = getComponent('chapters')!
      const [, secondSection] = data.chapters[0].sections
      const uid = list.getItemUid(list.schema, secondSection)
      await findField('chapters').find('a.dito-button--edit').trigger('click')
      await settle()
      stubConfirm(true)
      await admin.wrapper.find('.dito-button--remove').trigger('click')
      await settle()
      await admin.wrapper
        .find('.dito-buttons--main button[type="submit"]')
        .trigger('click')
      await settle()
      const [section] = data.chapters[0].sections
      expect(section.name).toBe('Two')
      expect(list.getItemUid(list.schema, section)).toBe(uid)
    })

    it('keeps the uids of new items when saving them', async () => {
      let lastId = 1
      const addIds = (item: Data) => ({
        ...item,
        ingredients: item.ingredients.map((ingredient: Data) => ({
          id: ++lastId,
          ...ingredient
        }))
      })
      const result = await mountForm({
        schema: createRecipeSchema(),
        data: { ingredients: [{ name: 'Flour' }] },
        request: ({ data }) => ({ data: addIds(data as Data) })
      })
      const list = result.getComponent('ingredients')!
      const uid = list.getItemUid(list.schema, result.data.ingredients[0])
      await result.submit()
      // The saved data replaces the form's data:
      const [ingredient] = result.data.ingredients
      expect(ingredient.id).toBe(2)
      expect(list.getItemUid(list.schema, ingredient)).toBe(uid)
    })
  })

  describe('columns', () => {
    it('passes the item that holds the list to `if`', async () => {
      const items: Data[] = []
      await mountForm({
        schema: {
          fields: {
            songs: {
              type: 'list',
              columns: {
                title: {
                  if({ item }: SchemaContext) {
                    items.push(item)
                    return true
                  }
                }
              }
            }
          }
        },
        data: { name: 'Album', songs: [{ title: 'One' }] }
      })
      expect(new Set(items.map(({ name }) => name))).toEqual(new Set(['Album']))
    })

    it('renders the cells of the columns with `render()`', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              columns: {
                title: {},
                pages: {
                  label: 'Length',
                  render: ({ value }: SchemaContext) => `${value} pages`
                }
              }
            }
          }
        },
        data: {
          books: [
            { title: 'Emma', pages: 474 },
            { title: 'Dune', pages: 412 }
          ]
        }
      })
      const field = findField('books')
      expect(field.findAll('th').map(th => th.text())).toEqual([
        'Title',
        'Length'
      ])
      expect(
        field
          .findAll('tbody tr')
          .map(row => row.findAll('td').map(cell => cell.text()))
      ).toEqual([
        ['Emma', '474 pages'],
        ['Dune', '412 pages']
      ])
    })
    it('shows strings of `render()` as text, and `html` as HTML', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              columns: {
                title: {
                  render: ({ value }: SchemaContext) => `<img src=x>${value}`
                },
                pages: {
                  render: ({ value }: SchemaContext) =>
                    html`<b>${value}</b> pages`
                }
              }
            }
          }
        },
        data: { books: [{ title: 'Emma', pages: 474 }] }
      })
      const cells = findField('books').findAll('tbody td')
      expect(cells[0].find('img').exists()).toBe(false)
      expect(cells[0].text()).toBe('<img src=x>Emma')
      expect(cells[1].find('b').text()).toBe('474')
    })

    it('passes the data path of the value to `render()`', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              columns: {
                title: { render: ({ dataPath }: SchemaContext) => dataPath }
              }
            }
          }
        },
        data: { books: [{ title: 'Emma' }] }
      })
      expect(findField('books').find('tbody td').text()).toBe(
        'books/0/title'
      )
    })

    it('shows loaded dates as their types format them', async () => {
      const { findField } = await mountForm({
        schema: {
          fields: {
            events: {
              type: 'list',
              columns: { day: {}, start: {}, doors: {} },
              form: {
                type: 'form',
                fields: {
                  day: { type: 'date' },
                  // Columns find components in sections too:
                  times: {
                    type: 'section',
                    fields: {
                      start: { type: 'datetime' },
                      doors: { type: 'time' }
                    }
                  }
                }
              }
            }
          }
        },
        data: {
          events: [
            {
              day: '2026-06-01',
              start: '2026-06-01T19:30',
              doors: '2026-06-01T18:45'
            }
          ]
        }
      })
      expect(
        findField('events')
          .findAll('tbody td')
          .map(cell => cell.text())
      ).toEqual(['June 1, 2026', 'June 1, 2026 at 07:30:00 PM', '06:45:00 PM'])
    })
  })

  it('spans the list buttons across the columns and edit buttons', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          books: {
            type: 'list',
            creatable: true,
            columns: { title: {}, pages: {} },
            form: { type: 'form', fields: { title: { type: 'text' } } }
          },
          authors: {
            type: 'list',
            creatable: true,
            deletable: true,
            columns: { name: {}, born: {} },
            form: { type: 'form', fields: { name: { type: 'text' } } }
          }
        }
      },
      data: {
        books: [{ title: 'Emma', pages: 474 }],
        authors: [{ name: 'Jane Austen', born: 1775 }]
      }
    })
    const getColspan = (dataPath: string) =>
      findField(dataPath).find('tfoot td.dito-table__buttons').attributes(
        'colspan'
      )
    expect(getColspan('books')).toBe('2')
    expect(getColspan('authors')).toBe('3')
  })

  describe('keyboard reordering', () => {
    it('moves items with their drag handles within the list', async () => {
      const { findField, data, settle } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              draggable: true,
              orderKey: 'position',
              columns: { title: {} }
            }
          }
        },
        data: {
          books: [{ title: 'Emma' }, { title: 'Dune' }, { title: 'Ulysses' }]
        }
      })
      const moveBook = async (index: number, key: string) => {
        await findField('books')
          .findAll('.dito-button--drag')
          [index].trigger('keydown', { key, altKey: true })
        await settle()
      }
      await moveBook(0, 'ArrowDown')
      expect(data.books).toEqual([
        { title: 'Dune', position: 0 },
        { title: 'Emma', position: 1 },
        { title: 'Ulysses', position: 2 }
      ])
      // Items can't move beyond the ends of the list:
      await moveBook(2, 'ArrowDown')
      await moveBook(0, 'ArrowUp')
      expect(data.books.map((book: Data) => book.title)).toEqual([
        'Dune',
        'Emma',
        'Ulysses'
      ])
    })

    it('moves inlined items with their drag handles', async () => {
      const { findField, data, settle } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              inlined: true,
              draggable: true,
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        data: { books: [{ title: 'Emma' }, { title: 'Dune' }] }
      })
      const item = findField('books').find('.dito-schema-inlined')
      await item.trigger('mouseenter')
      await item
        .find('.dito-button--drag')
        .trigger('keydown', { key: 'ArrowDown', altKey: true })
      await settle()
      expect(data.books.map((book: Data) => book.title)).toEqual([
        'Dune', 'Emma'
      ])
    })
  })

  describe('serializing', () => {
    it('sends empty lists as `null` with `serializeValue()`', async () => {
      const { findField, submit } = await mountForm({
        schema: createRecipeSchema({
          deletable: true,
          computeValue: ({ value }: SchemaContext) => value ?? [],
          serializeValue: ({ value }: SchemaContext) =>
            value?.length > 0 ? value : null
        }),
        data: { ingredients: [{ name: 'Flour', amount: 1 }] },
        request: ({ data }) => ({ data })
      })
      stubConfirm(true)
      await findField('ingredients')
        .find('.dito-button--remove')
        .trigger('click')
      // The confirmation dialog resolves asynchronously, see `stubConfirm()`:
      await flushPromises()
      expect(await submit()).toMatchObject({ ingredients: null })
    })

    it('fills in `null` lists through `computeValue()`', async () => {
      const { data } = await mountForm({
        schema: createRecipeSchema({
          computeValue: ({ value }: SchemaContext) => value ?? []
        }),
        data: { ingredients: null }
      })
      expect(data.ingredients).toEqual([])
    })
  })

  describe('validation', () => {
    it(`shows the errors of the items' values when submitting`, async () => {
      const request = vi.fn(({ data }) => ({ data }))
      const { submit, getErrors } = await mountForm({
        schema: createRecipeSchema(),
        data: {
          ingredients: [{ name: 'Flour' }, { name: '' }]
        },
        request
      })
      expect(await submit()).toBe(null)
      expect(getErrors('ingredients/1/name')).toEqual([
        'The Name field is required.'
      ])
      expect(getErrors('ingredients/0/name')).toEqual([])
    })

    it('marks the rows of items with errors in their forms', async () => {
      const { routeComponent, findField, data } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              editable: true,
              itemLabel: 'title',
              form: {
                type: 'form',
                fields: { title: { type: 'text', required: true } }
              }
            }
          }
        },
        data: { chapters: [{ title: 'One' }, { title: '' }] }
      })
      const getMarkedRows = () =>
        findField('chapters')
          .findAll('tbody > tr')
          .map(row => row.classes('dito-table__row--error'))
      expect(getMarkedRows()).toEqual([false, false])
      expect(routeComponent.dataContext.validate()).toBe(false)
      await flushPromises()
      expect(getMarkedRows()).toEqual([false, true])
      data.chapters[1].title = 'Two'
      await flushPromises()
      expect(getMarkedRows()).toEqual([false, false])
    })

    it('reveals collapsed items with errors', async () => {
      const { findField, submit, getErrors } = await mountForm({
        schema: createRecipeSchema({ collapsible: true, collapsed: true }),
        data: { ingredients: [{ name: '' }] },
        request: ({ data }) => ({ data })
      })
      expect(getItemNames(findField('ingredients'))).toEqual([])
      expect(await submit()).toBe(null)
      expect(getItemNames(findField('ingredients'))).toEqual([''])
      expect(getErrors('ingredients/0/name')).toHaveLength(1)
    })
  })

  describe('long lists', () => {
    // Hold the idle callbacks and frames in which long lists render their
    // items, as the tests can't look at the list between them otherwise:
    const frames = new Map<number, FrameRequestCallback>()
    let lastFrame = 0
    const requestFrame = (callback: FrameRequestCallback) => {
      frames.set(++lastFrame, callback)
      return lastFrame
    }
    const cancelFrame = (frame: number) => frames.delete(frame)
    beforeEach(() => {
      frames.clear()
      vi.stubGlobal('requestIdleCallback', requestFrame)
      vi.stubGlobal('cancelIdleCallback', cancelFrame)
      vi.stubGlobal('requestAnimationFrame', requestFrame)
      vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    })
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const runFrames = async () => {
      for (const [frame, callback] of frames) {
        frames.delete(frame)
        callback(performance.now())
        await flushPromises()
      }
    }

    const createIngredients = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `${index}` }))

    // Items of a header and 26 fields, of which steps of 100 fields render 3:
    const noteFields = Object.fromEntries(
      Array.from({ length: 24 }, (_, index) => [
        `note${index}`,
        { type: 'text' }
      ])
    )
    const createLongRecipeSchema = (ingredients?: Schema) =>
      createRecipeSchema({
        form: {
          ...ingredientForm,
          fields: { ...ingredientForm.fields, ...noteFields }
        },
        ...ingredients
      })

    it('renders the first items right away and the others in frames', async () => {
      const { findField } = await mountSchema({
        schema: createLongRecipeSchema(),
        data: { ingredients: createIngredients(12) }
      })
      const field = findField('ingredients')
      expect(getItemNames(field)).toEqual(['0', '1', '2'])
      await runFrames()
      expect(getItemNames(field)).toEqual(
        createIngredients(12).map(({ name }: Data) => name)
      )
    })

    it('renders lists of short items at once', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema(),
        data: { ingredients: createIngredients(12) }
      })
      expect(getItemNames(findField('ingredients'))).toHaveLength(12)
      expect(frames.size).toBe(0)
    })

    it('renders lists of collapsed items at once', async () => {
      const { findField } = await mountSchema({
        schema: createLongRecipeSchema({ collapsible: true, collapsed: true }),
        data: { ingredients: createIngredients(12) }
      })
      const field = findField('ingredients')
      expect(field.findAllComponents(DitoSchemaInlined)).toHaveLength(12)
      expect(frames.size).toBe(0)
    })

    it('renders the others in animation frames without idle callbacks', async () => {
      vi.stubGlobal('requestIdleCallback', undefined)
      vi.stubGlobal('cancelIdleCallback', undefined)
      const requestAnimationFrame = vi.fn(requestFrame)
      vi.stubGlobal('requestAnimationFrame', requestAnimationFrame)
      const { findField } = await mountSchema({
        schema: createLongRecipeSchema(),
        data: { ingredients: createIngredients(12) }
      })
      const field = findField('ingredients')
      expect(getItemNames(field)).toHaveLength(3)
      await runFrames()
      expect(getItemNames(field)).toHaveLength(12)
      expect(requestAnimationFrame).toHaveBeenCalled()
    })

    it('renders items added after the others right away', async () => {
      const { findField } = await mountSchema({
        schema: createRecipeSchema({ creatable: true }),
        data: { ingredients: createIngredients(12) }
      })
      await runFrames()
      const field = findField('ingredients')
      await field.find('button.dito-create-button').trigger('click')
      await flushPromises()
      expect(getItemNames(field)).toHaveLength(13)
      expect(frames.size).toBe(0)
    })

    it('renders the items of nested lists along with their item', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              form: { type: 'form', ...createLongRecipeSchema() }
            }
          }
        },
        data: {
          chapters: Array.from({ length: 2 }, () => ({
            ingredients: createIngredients(4)
          }))
        }
      })
      const getCounts = () =>
        Array.from({ length: 2 }, (_, index) =>
          findField(`chapters/${index}/ingredients`)
        )
          .filter(field => field.exists())
          .map(field => getItemNames(field).length)
      // Lists of 4 long items render 3 of them first, but nested in a chapter
      // they render along with it, and the chapters one per step:
      expect(getCounts()).toEqual([4])
      await runFrames()
      expect(getCounts()).toEqual([4, 4])
    })

    describe(`collapsible: 'all'`, () => {
      const mountCollapsedList = async () => {
        const result = await mountSchema({
          schema: createLongRecipeSchema({
            collapsible: 'all',
            collapsed: true
          }),
          data: { ingredients: createIngredients(12) }
        })
        await runFrames()
        const field = result.findField('ingredients')
        const toggleAll = field.find('.dito-chevron--double')
        const clickToggleAll = async () => {
          await toggleAll.trigger('click')
          await flushPromises()
        }
        return { ...result, field, toggleAll, clickToggleAll }
      }

      it('expands the first items right away and the others in frames', async () => {
        const { field, toggleAll, clickToggleAll } = await mountCollapsedList()
        await clickToggleAll()
        expect(getItemNames(field)).toEqual(['0', '1', '2'])
        // While expanding, the toggle collapses all items:
        expect(toggleAll.attributes('aria-label')).toBe('Collapse All')
        expect(toggleAll.attributes('aria-expanded')).toBe('true')
        await runFrames()
        expect(getItemNames(field)).toEqual(
          createIngredients(12).map(({ name }: Data) => name)
        )
        expect(toggleAll.attributes('aria-label')).toBe('Collapse All')
      })

      it('collapses all items while expanding them', async () => {
        const { field, toggleAll, clickToggleAll } = await mountCollapsedList()
        await clickToggleAll()
        expect(getItemNames(field)).toHaveLength(3)
        await clickToggleAll()
        await runFrames()
        expect(getItemNames(field)).toEqual([])
        expect(toggleAll.attributes('aria-label')).toBe('Expand All')
      })

      it('stops expanding when the list unmounts', async () => {
        const { admin, clickToggleAll } = await mountCollapsedList()
        // Expanding requests its next step before the items' transitions:
        const expandFrame = lastFrame + 1
        await clickToggleAll()
        expect(frames.has(expandFrame)).toBe(true)
        unmountAdmin(admin)
        expect(frames.has(expandFrame)).toBe(false)
      })
    })

    it('shows and focuses errors in items that the list has yet to render', async () => {
      const ingredients = createIngredients(12)
      ingredients[10].name = ''
      const { findField, submit, getErrors } = await mountForm({
        schema: createLongRecipeSchema(),
        data: { ingredients },
        request: ({ data }) => ({ data })
      })
      expect(findField('ingredients/10/name').exists()).toBe(false)
      expect(await submit()).toBe(null)
      expect(getErrors('ingredients/10/name')).toEqual([
        'The Name field is required.'
      ])
      expect(document.activeElement).toBe(
        findField('ingredients/10/name').find('input').element
      )
    })

    it('shows errors in lists of items that the list has yet to render', async () => {
      const chapters = Array.from({ length: 12 }, () => ({
        ingredients: createIngredients(12)
      }))
      chapters[10].ingredients[8].name = ''
      const { findField, submit, getErrors } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              form: { type: 'form', ...createRecipeSchema() }
            }
          }
        },
        data: { chapters },
        request: ({ data }) => ({ data })
      })
      expect(await submit()).toBe(null)
      const dataPath = 'chapters/10/ingredients/8/name'
      expect(getErrors(dataPath)).toEqual(['The Name field is required.'])
      expect(document.activeElement).toBe(
        findField(dataPath).find('input').element
      )
    })

    it('opens the forms below items that the list has yet to render', async () => {
      const { routeComponent } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              form: {
                type: 'form',
                fields: {
                  ...noteFields,
                  notes: {
                    type: 'list',
                    editable: true,
                    form: {
                      type: 'form',
                      fields: { text: { type: 'text' } }
                    }
                  }
                }
              }
            }
          }
        },
        data: {
          chapters: Array.from({ length: 12 }, (_, index) => ({
            notes: [{ text: `${index}` }]
          }))
        },
        // Loaded directly, as on reload:
        path: '/items/1/chapters/10/notes/0'
      })
      expect(routeComponent.routeContext.path).toBe(
        '/items/1/chapters/10/notes/0'
      )
      expect(routeComponent.data.text).toBe('10')
    })
  })

  describe('query', () => {
    async function mountBooksView() {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              paginate: 2,
              scopes: { all: {}, drafts: {} },
              columns: { title: { sortable: true } }
            }
          }
        },
        request: () => ({
          data: { results: [{ id: 1, title: 'Emma' }], total: 5 }
        })
      })
      await admin.navigate('/books?page=2')
      const getLoadQueries = () =>
        admin.request.mock.calls
          .map(([options]) => options)
          .filter(({ url }) => url === '/books')
          .map(({ query }) => query)
      return { admin, getLoadQueries }
    }

    it('adds the defaults to the route query and loads once', async () => {
      const { admin, getLoadQueries } = await mountBooksView()
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'all',
        page: '2'
      })
      // The scope stays in the route, the server knows none:
      expect(getLoadQueries()).toEqual([{ range: '4,5' }])
    })

    it('changes the scope through the route and resets the page', async () => {
      const { admin, getLoadQueries } = await mountBooksView()
      const scopeButton = admin.wrapper.findAll('.dito-scopes button')[1]
      await scopeButton.trigger('click')
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'drafts',
        page: '0'
      })
      expect(getLoadQueries().at(-1)).toEqual({ range: '0,1' })
      expect(scopeButton.attributes('aria-pressed')).toBe('true')
    })

    it('sorts by columns through the route and resets the page', async () => {
      const { admin, getLoadQueries } = await mountBooksView()
      await admin.wrapper.find('.dito-table-head button').trigger('click')
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'all',
        page: '0',
        order: 'title asc'
      })
      expect(getLoadQueries().at(-1)).toEqual({
        order: 'title asc',
        range: '0,1'
      })
    })
  })

  describe('scopes with filters', () => {
    async function mountScopedBooksView(path: string) {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              scopes: {
                all: { filter: {} },
                newest: { filter: { published: true }, order: 'title desc' },
                oldest: { filter: { published: true }, order: 'title asc' },
                drafts: 'Drafts',
                titles: { label: 'Titles', order: 'title asc' }
              },
              columns: { title: { sortable: true, defaultSort: 'desc' } }
            }
          }
        },
        request: () => ({ data: [] })
      })
      await admin.navigate(path)
      const buttons = admin.wrapper.findAll('.dito-scopes button')
      const getLoadQuery = () =>
        admin.request.mock.calls.at(-1)![0].query as Data
      const getPressed = () =>
        buttons.map(button => button.attributes('aria-pressed'))
      return { admin, buttons, getLoadQuery, getPressed }
    }

    it('sends the filters and the order of the scope', async () => {
      const { admin, buttons, getLoadQuery } = await mountScopedBooksView(
        '/books?filter=title:"contains","Emma"'
      )
      await buttons[2].trigger('click')
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'oldest',
        filter: 'title:"contains","Emma"'
      })
      expect(getLoadQuery()).toEqual({
        filter: ['title:"contains","Emma"', 'published:true'],
        order: 'title asc'
      })
      await buttons[0].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({
        filter: ['title:"contains","Emma"'],
        order: 'title desc'
      })
    })

    it('sends nothing for scopes without filter or order', async () => {
      const { buttons, getLoadQuery } = await mountScopedBooksView('/books')
      await buttons[2].trigger('click')
      await flushPromises()
      await buttons[3].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({ order: 'title desc' })
    })

    it('sends the order of scopes with only `order`', async () => {
      const { buttons, getLoadQuery } = await mountScopedBooksView('/books')
      await buttons[4].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({ order: 'title asc' })
    })

    it('sends the filters of the default scope', async () => {
      const { admin, getLoadQuery } = await mountScopedBooksView('/books')
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'all',
        order: 'title desc'
      })
      expect(getLoadQuery()).toEqual({ order: 'title desc' })
    })

    it('replaces filters of the same name with the scope', async () => {
      // The server applies all filters, so the scope's replace the panel's,
      // also negated ones, but leave the others:
      const { buttons, getLoadQuery } = await mountScopedBooksView(
        '/books?filter=published:false&filter=!published:true&filter=title:"Emma"'
      )
      await buttons[1].trigger('click')
      await flushPromises()
      expect(getLoadQuery().filter).toEqual(['title:"Emma"', 'published:true'])
    })

    it('provides the query of the server as `sourceQuery`', async () => {
      const { admin } = await mountScopedBooksView('/books?scope=newest')
      const view = admin.getRouteComponent(component => !component.isForm)!
      expect(admin.getContext(view, 'books').sourceQuery).toEqual({
        filter: ['published:true'],
        order: 'title desc'
      })
    })

    it('keeps the scope when sorting by a column', async () => {
      const { admin, buttons, getLoadQuery, getPressed } =
        await mountScopedBooksView('/books')
      await buttons[2].trigger('click')
      await flushPromises()
      await admin.wrapper.find('.dito-table-head button').trigger('click')
      await flushPromises()
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'oldest',
        order: 'title desc'
      })
      expect(getLoadQuery()).toEqual({
        filter: ['published:true'],
        order: 'title desc'
      })
      expect(getPressed()).toEqual(['false', 'false', 'true', 'false', 'false'])
    })

    it('tells apart scopes with the same filters', async () => {
      const { buttons, getLoadQuery, getPressed } =
        await mountScopedBooksView('/books')
      await buttons[1].trigger('click')
      await flushPromises()
      expect(getPressed()).toEqual(['false', 'true', 'false', 'false', 'false'])
      await buttons[2].trigger('click')
      await flushPromises()
      expect(getPressed()).toEqual(['false', 'false', 'true', 'false', 'false'])
      expect(getLoadQuery().order).toBe('title asc')
    })

    it('restores the scope of the route', async () => {
      const { getLoadQuery, getPressed } = await mountScopedBooksView(
        '/books?scope=newest'
      )
      expect(getPressed()).toEqual(['false', 'true', 'false', 'false', 'false'])
      expect(getLoadQuery()).toEqual({
        filter: ['published:true'],
        order: 'title desc'
      })
    })
  })

  describe('scopes with filter callbacks', () => {
    async function mountBooksByAuthorView(path: string) {
      const admin = await mountAdmin({
        views: {
          books: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'books' },
              scopes: {
                all: { filter: {} },
                mine: {
                  label: 'Mine',
                  filter: ({ user }) => ({ author: user!.id })
                },
                published: { filter: { published: true } }
              }
            }
          }
        },
        request: () => ({ data: [] })
      })
      await admin.navigate(path)
      const buttons = admin.wrapper.findAll('.dito-scopes button')
      const getLoadQuery = () =>
        admin.request.mock.calls.at(-1)![0].query as Data
      return { admin, buttons, getLoadQuery }
    }

    it('sends the filters that the callback returns', async () => {
      const { admin, getLoadQuery } = await mountBooksByAuthorView(
        '/books?scope=mine&filter=title:"contains","Emma"'
      )
      expect(admin.router.currentRoute.value.query).toEqual({
        scope: 'mine',
        filter: 'title:"contains","Emma"'
      })
      expect(getLoadQuery()).toEqual({
        filter: ['title:"contains","Emma"', 'author:1']
      })
    })

    it('switches between callback and object filters', async () => {
      const { buttons, getLoadQuery } = await mountBooksByAuthorView('/books')
      expect(getLoadQuery()).toEqual({})
      await buttons[1].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({ filter: ['author:1'] })
      await buttons[2].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({ filter: ['published:true'] })
      await buttons[1].trigger('click')
      await flushPromises()
      expect(getLoadQuery()).toEqual({ filter: ['author:1'] })
    })
  })

  describe('filters', () => {
    async function mountFilteredRecipes(request: Request) {
      return mountSchema({
        schema: {
          fields: {
            recipes: {
              type: 'list',
              resource: { path: 'recipes' },
              paginate: 2,
              filters: { title: { filter: 'text' } },
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        request
      })
    }

    it('loads the list with the query of the filters panel', async () => {
      const request = vi.fn<Request>(() => ({
        data: { results: [{ id: 1, title: 'Soup' }], total: 1 }
      }))
      const { wrapper, getComponent } = await mountFilteredRecipes(request)
      const recipes = getComponent('recipes')!
      recipes.listQuery.update({ page: 1 })
      await flushPromises()
      expect(recipes.listQuery.query.page).toBe('1')
      const panel = wrapper.find('.dito-panel')
      await enterValue(panel.find('input[type="text"]'), 'Soup')
      await panel.find('button[type="submit"]').trigger('click')
      await flushPromises()
      // Filtering resets the page, as the filtered list has other pages:
      expect(recipes.listQuery.query).toMatchObject({
        filter: ['title:"Soup"'],
        page: '0'
      })
      expect(JSON.stringify(request.mock.lastCall![0].query)).toContain(
        'title:\\"Soup\\"'
      )
    })

    it('shows the filters of the route query in the panel', async () => {
      const admin = await mountAdmin({
        views: {
          recipes: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'recipes' },
              filters: { title: { filter: 'text' } }
            }
          }
        },
        request: () => ({ data: { results: [], total: 0 } })
      })
      await admin.navigate('/recipes?filter=title:"Soup"')
      const input = admin.wrapper.find<HTMLInputElement>(
        '.dito-panel input[type="text"]'
      )
      expect(input.element.value).toBe('Soup')
    })

    it('loads the options of filters from their callbacks once', async () => {
      const request = vi.fn(({ url }) => ({
        data: url === 'tags' ? ['soup', 'salad'] : { results: [], total: 0 }
      }))
      const options = vi.fn(async ({ request }) => request({ url: 'tags' }))
      const admin = await mountAdmin({
        views: {
          recipes: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'recipes' },
              filters: {
                tag: { fields: { tag: { type: 'multiselect', options } } }
              }
            }
          }
        },
        request
      })
      await admin.navigate('/recipes?filter=tag:"soup"')
      // Only the component loads them, not the walks of the panel's data:
      expect(options).toHaveBeenCalledTimes(1)
      const input = admin.wrapper.find<HTMLInputElement>(
        '.dito-panel .dito-multiselect__input'
      )
      expect(input.element.value).toBe('Soup')
    })

    it('gives the callbacks of filters the services of the admin', async () => {
      const apis: unknown[] = []
      const admin = await mountAdmin({
        views: {
          recipes: {
            type: 'view',
            field: {
              type: 'list',
              resource: { path: 'recipes' },
              filters: {
                tag: {
                  fields: {
                    tag: {
                      type: 'multiselect',
                      options: ['soup', 'salad'],
                      multiple({ api }) {
                        apis.push(api)
                        return false
                      }
                    }
                  }
                }
              }
            }
          }
        },
        request: () => ({ data: { results: [], total: 0 } })
      })
      await admin.navigate('/recipes?filter=tag:"soup"')
      expect(apis.length).toBeGreaterThan(0)
      expect(apis).not.toContain(null)
    })

    it('clears the filters to their defaults and applies them', async () => {
      const request = vi.fn(({ query }) => {
        if (JSON.stringify(query).includes('Soup')) {
          throw new RequestError({
            status: 400,
            statusText: 'Error',
            data: {
              type: 'FilterValidation',
              message: 'The query filter is not valid',
              errors: { 'course/course': [{ message: 'is no course' }] }
            }
          } as RequestMethodResponse<unknown>)
        }
        return { data: { results: [], total: 0 } }
      })
      const { wrapper, getComponent } = await mountSchema({
        schema: {
          fields: {
            recipes: {
              type: 'list',
              resource: { path: 'recipes' },
              filters: {
                course: {
                  fields: { course: { type: 'text', default: 'Main' } }
                }
              },
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        request
      })
      const recipes = getComponent('recipes')!
      const panel = wrapper.find('.dito-panel')
      const input = panel.find<HTMLInputElement>('input[type="text"]')
      expect(input.element.value).toBe('Main')
      await enterValue(input, 'Soup')
      await panel.find('button[type="submit"]').trigger('click')
      await flushPromises()
      expect(recipes.listQuery.query.filter).toEqual(['course:"Soup"'])
      expect(panel.findAll('.dito-errors li').length).toBe(1)
      await panel.find('button[id$="clear"]').trigger('click')
      await flushPromises()
      // The filters are applied with their defaults:
      expect(recipes.listQuery.query.filter).toEqual(['course:"Main"'])
      expect(input.element.value).toBe('Main')
      expect(panel.findAll('.dito-errors li').length).toBe(0)
      // Changes apply the cleared data:
      await enterValue(input, 'Dessert')
      await flushPromises()
      expect(recipes.listQuery.query.filter).toEqual(['course:"Dessert"'])
    })

    it('notifies filter errors of lists without filters panel', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await mountSchema({
        schema: {
          fields: {
            recipes: {
              type: 'list',
              resource: { path: 'recipes' },
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        request() {
          throw new RequestError({
            status: 400,
            statusText: 'Error',
            data: {
              type: 'FilterValidation',
              message: 'The query filter is not valid',
              errors: { 'title/text': [{ message: 'must be shorter' }] }
            }
          } as RequestMethodResponse<unknown>)
        }
      })
      const texts = [...document.querySelectorAll('.dito-notification')].map(
        notification => notification.textContent
      )
      expect(texts.join()).toContain('The query filter is not valid')
    })

    it('shows filter errors on the filters panel', async () => {
      const { wrapper } = await mountSchema({
        schema: {
          fields: {
            recipes: {
              type: 'list',
              resource: { path: 'recipes' },
              filters: { title: { filter: 'text' } },
              form: { type: 'form', fields: { title: { type: 'text' } } }
            }
          }
        },
        request() {
          throw new RequestError({
            status: 400,
            statusText: 'Error',
            data: {
              type: 'FilterValidation',
              message: 'The query filter is not valid',
              errors: { 'title/text': [{ message: 'must be shorter' }] }
            }
          } as RequestMethodResponse<unknown>)
        }
      })
      const errors = wrapper
        .find('.dito-panel')
        .findAll('.dito-errors li')
        .map(item => item.text())
      expect(errors).toEqual(['The Text field must be shorter.'])
      // The errors are highlighted instead of notifying the request error:
      const texts = [...document.querySelectorAll('.dito-notification')].map(
        notification => notification.textContent
      )
      expect(texts.join()).toContain('Please correct the highlighted errors.')
      expect(texts.join()).not.toContain('The query filter is not valid')
    })
  })
})
