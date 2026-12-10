import { toRaw } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { html } from '@ditojs/utils'
import { mountSchema, mountForm } from '../test/mount.ts'
import { useSourceItems } from './useSourceItems.ts'
import type { SchemaContext } from '../../types/index.d.ts'

const bookForm = {
  type: 'form',
  label: 'Book',
  fields: { title: { type: 'text' } }
}

const maliciousTitle = '<img src="x" onerror="alert(1)">'

describe('useSourceItems()', () => {
  describe('getItemLabel()', () => {
    it('escapes the values of items in list labels', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: { type: 'list', itemLabel: 'title', form: bookForm }
          }
        },
        data: { books: [{ title: maliciousTitle }] }
      })
      const field = findField('books')
      expect(field.find('img').exists()).toBe(false)
      expect(field.text()).toContain(maliciousTitle)
    })

    it('escapes the values of items in inlined labels', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              itemLabel: 'title',
              inlined: true,
              collapsible: true,
              collapsed: true,
              form: bookForm
            }
          }
        },
        data: { books: [{ title: maliciousTitle }] }
      })
      const label = findField('books').find('.dito-label')
      expect(label.find('img').exists()).toBe(false)
      expect(label.text()).toContain(maliciousTitle)
    })

    it('escapes the values of objects in their labels', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            book: { type: 'object', itemLabel: 'title', form: bookForm }
          }
        },
        data: { book: { title: maliciousTitle } }
      })
      const field = findField('book')
      expect(field.find('img').exists()).toBe(false)
      expect(field.text()).toContain(maliciousTitle)
    })

    it('escapes the values of tree items in their labels', async () => {
      const { findField } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'tree-list',
              path: 'chapters',
              itemLabel: 'title',
              form: bookForm,
              children: {
                name: 'sections',
                path: 'sections',
                itemLabel: 'title',
                form: bookForm
              }
            }
          }
        },
        data: {
          chapters: [{ title: maliciousTitle, sections: [{ title: 'Intro' }] }]
        }
      })
      await flushPromises()
      const field = findField('chapters')
      expect(field.find('img').exists()).toBe(false)
      expect(field.find('.dito-tree-item__label').text()).toBe(maliciousTitle)
      expect(
        field.find('.dito-tree-item__branch').attributes('aria-label')
      ).toBe(
        maliciousTitle
      )
    })

    it('escapes the text that `itemLabel()` returns', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              itemLabel: ({ item }: SchemaContext) => `<b>${item.title}</b>`,
              form: bookForm
            }
          }
        },
        data: { books: [{ title: 'Emma' }] }
      })
      const field = findField('books')
      expect(field.find('b').exists()).toBe(false)
      expect(field.text()).toContain('<b>Emma</b>')
    })

    it('keeps the HTML that `itemLabel()` returns as `html`', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              itemLabel: ({ item }: SchemaContext) =>
                html`<b>${item.title}</b>`,
              form: bookForm
            }
          }
        },
        data: { books: [{ title: 'Emma' }] }
      })
      expect(findField('books').find('b').text()).toBe('Emma')
    })

    it('escapes the form label in extended labels', async () => {
      const { findField } = await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              inlined: true,
              collapsible: true,
              form: { ...bookForm, label: 'Book <i>' }
            }
          }
        },
        data: { books: [{}] }
      })
      const label = findField('books').find('.dito-label')
      expect(label.find('i').exists()).toBe(false)
      expect(label.text()).toContain('Book <i> 1')
    })
  })

  describe('itemLabel()', () => {
    it('receives the form label as text', async () => {
      const formLabels: unknown[] = []
      await mountSchema({
        schema: {
          fields: {
            books: {
              type: 'list',
              itemLabel: ({ item, formLabel }: SchemaContext) => {
                formLabels.push(formLabel)
                return item.title
              },
              form: { ...bookForm, label: html`<b>Book</b> &amp; co` }
            }
          }
        },
        data: { books: [{ title: 'Emma' }] }
      })
      expect(formLabels).toContain('Book & co')
    })

    it('receives the data path and form label of the item', async () => {
      const contexts: Pick<SchemaContext, 'dataPath' | 'formLabel'>[] = []
      const { admin } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              editable: true,
              itemLabel: ({ item, dataPath, formLabel }: SchemaContext) => {
                contexts.push({ dataPath, formLabel })
                return item.title
              },
              form: {
                type: 'form',
                label: 'Chapter',
                fields: { title: { type: 'text' } }
              }
            }
          }
        },
        data: { chapters: [{ title: 'Prologue' }] }
      })
      expect(contexts).toContainEqual({
        dataPath: 'chapters/0',
        formLabel: 'Chapter'
      })
      // The form of the item labels it with the data path of its item too:
      contexts.length = 0
      await admin.navigate('/items/1/chapters/0')
      expect(contexts).toContainEqual({
        dataPath: 'chapters/0',
        formLabel: 'Chapter'
      })
      expect(contexts.map(({ dataPath }) => dataPath)).not.toContain(
        'chapters/0/chapters'
      )
    })
  })

  describe('contexts of items', () => {
    it('receive the root and parent items in `itemLabel()` and `render()`', async () => {
      const contexts: SchemaContext[] = []
      const getLabel = (context: SchemaContext) => {
        contexts.push(context)
        return context.item.title
      }
      const chapter = {
        type: 'form',
        fields: { title: { type: 'text' } }
      }
      const { data } = await mountForm({
        schema: {
          fields: {
            title: { type: 'text' },
            chapters: { type: 'list', itemLabel: getLabel, form: chapter },
            notes: { type: 'list', render: getLabel, form: chapter }
          }
        },
        data: {
          title: 'Emma',
          chapters: [{ title: 'One' }],
          notes: [{ title: 'Two' }]
        }
      })
      expect(contexts.map(({ item }) => item.title)).toEqual(
        expect.arrayContaining(['One', 'Two'])
      )
      for (const { rootItem, parentItem } of contexts) {
        expect(rootItem.title).toBe('Emma')
        expect(toRaw(parentItem)).toBe(toRaw(data))
      }
    })

    it('receive the schema and name of their list', async () => {
      const contexts: Pick<SchemaContext, 'schema' | 'name'>[] = []
      const getLabel = ({ schema, name, item }: SchemaContext) => {
        contexts.push({ schema, name })
        return item.title
      }
      const chapter = {
        type: 'form',
        fields: { title: { type: 'text' } }
      }
      const chapters = { type: 'list', itemLabel: getLabel, form: chapter }
      const notes = { type: 'list', render: getLabel, form: chapter }
      await mountSchema({
        schema: { fields: { chapters, notes } },
        data: { chapters: [{ title: 'One' }], notes: [{ title: 'Two' }] }
      })
      expect(contexts).toContainEqual({ schema: chapters, name: 'chapters' })
      expect(contexts).toContainEqual({ schema: notes, name: 'notes' })
    })
  })

  describe('getItemDataPath()', () => {
    it('appends the index, and the name of other source schemas', () => {
      const schema = { name: 'books', type: 'list', form: bookForm }
      const { getItemDataPath } = useSourceItems({
        // @ts-expect-error `getItemDataPath()` reads no services.
        services: null,
        // @ts-expect-error Nor a context.
        getContext: () => null,
        getSchema: () => schema,
        getDataPath: () => 'books'
      })
      expect(getItemDataPath(schema, 0)).toBe('books/0')
      expect(getItemDataPath(schema)).toBe('books')
      // Nested sources, e.g. the children of tree lists, by their name:
      expect(getItemDataPath({ name: 'chapters' }, 2)).toBe('books/chapters/2')
    })
  })
})
