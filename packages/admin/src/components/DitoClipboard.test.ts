import { vi, type Mock } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import appState from '../appState.ts'
import { copyClipboardData, getClipboardData } from '../utils/clipboard.ts'
import { mountForm, settle, isForm } from '../test/mount.ts'
import type { Data, Schema } from '../utils/types.ts'
import type {
  ClipboardConfig,
  Fields,
  SchemaContext
} from '../../types/index.d.ts'

function getNotificationTexts() {
  return [...document.querySelectorAll('.dito-notification')].map(
    notification => notification.textContent
  )
}

async function mountBookForm(clipboard: ClipboardConfig = true) {
  const result = await mountForm({
    schema: {
      clipboard,
      fields: { title: { type: 'text' } }
    },
    data: { title: 'Emma' }
  })
  const { wrapper } = result
  return {
    ...result,
    copyButton: wrapper.find('.dito-clipboard .dito-button--copy'),
    pasteButton: wrapper.find('.dito-clipboard .dito-button--paste')
  }
}

describe('DitoClipboard', () => {
  const isChrome = appState.agent.chrome
  let alert: Mock

  beforeEach(() => {
    // Notifications are logged too:
    vi.spyOn(console, 'error').mockImplementation(() => {})
    alert = vi.fn()
    vi.stubGlobal('alert', alert)
  })

  afterEach(async () => {
    appState.agent.chrome = isChrome
    await copyClipboardData('reset', null)
    vi.restoreAllMocks()
  })

  it('pastes copied data, also without a system clipboard', async () => {
    const { copyButton, pasteButton, findField } = await mountBookForm()
    vi.spyOn(navigator.clipboard, 'readText').mockRejectedValue(
      new Error('Read permission denied')
    )
    expect(pasteButton.attributes('disabled')).toBeDefined()
    await copyButton.trigger('click')
    await flushPromises()
    expect(pasteButton.attributes('disabled')).toBeUndefined()
    const input = findField('title').find('input')
    await input.setValue('Persuasion')
    await pasteButton.trigger('click')
    await flushPromises()
    expect(input.element.value).toBe('Emma')
  })

  it(`doesn't make the data dirty by pasting the same values`, async () => {
    const { copyButton, pasteButton, dataModel } = await mountBookForm()
    await copyButton.trigger('click')
    await flushPromises()
    await pasteButton.trigger('click')
    await flushPromises()
    expect(dataModel.isDirty).toBe(false)
  })

  it('pastes the result of `clipboard.paste()` as new items', async () => {
    const paste = vi.fn(({ clipboardItem }) => clipboardItem)
    const { wrapper, data, dataModel } = await mountForm({
      schema: {
        clipboard: { paste },
        fields: {
          authors: {
            type: 'list',
            inlined: true,
            form: { type: 'form', fields: { name: { type: 'text' } } }
          },
          mainAuthor: {
            type: 'select',
            relate: true,
            options: { dataPath: 'authors', label: 'name' }
          }
        }
      },
      data: { authors: [{ id: 7, name: 'Jane Austen' }], mainAuthor: { id: 7 } }
    })
    await wrapper.find('.dito-clipboard .dito-button--copy').trigger('click')
    await flushPromises()
    await wrapper.find('.dito-clipboard .dito-button--paste').trigger('click')
    await flushPromises()
    // `paste()` receives the copied data, with temporary ids of related items:
    const [[{ clipboardItem }]] = paste.mock.calls
    expect(clipboardItem).toEqual({
      authors: [{ id: expect.stringMatching(/^@\d+$/), name: 'Jane Austen' }],
      mainAuthor: { id: clipboardItem.authors[0].id }
    })
    const [author] = data.authors
    expect(author).toEqual({
      id: expect.stringMatching(/^@\d+$/),
      name: 'Jane Austen'
    })
    expect(data.mainAuthor).toMatchObject({ id: author.id })
    expect(dataModel.isDirty).toBe(true)
  })

  it('reads the system clipboard in Chrome to enable pasting', async () => {
    appState.agent.chrome = true
    vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue(
      JSON.stringify({ $name: 'items', title: 'Dune' })
    )
    const { pasteButton, findField } = await mountBookForm()
    // The clipboards of earlier tests already read it, so gain focus:
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(pasteButton.attributes('disabled')).toBeUndefined()
    await pasteButton.trigger('click')
    await flushPromises()
    expect(findField('title').find('input').element.value).toBe('Dune')
  })

  it(`doesn't enable pasting data of other schemas`, async () => {
    const { pasteButton } = await mountBookForm()
    await copyClipboardData('author', { name: 'Jane' })
    await flushPromises()
    expect(pasteButton.attributes('disabled')).toBeDefined()
  })

  it('notifies malformed clipboard data when pasting', async () => {
    const { copyButton, pasteButton } = await mountBookForm()
    await copyButton.trigger('click')
    await flushPromises()
    vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('{ title')
    await pasteButton.trigger('click')
    await flushPromises()
    expect(alert).not.toHaveBeenCalled()
    expect(getNotificationTexts().join()).toContain(
      'The data in the clipboard appears to be malformed'
    )
  })

  it('copies the items of nested forms without their ids', async () => {
    const { admin } = await mountForm({
      schema: {
        fields: {
          chapters: {
            type: 'list',
            editable: true,
            itemLabel: 'title',
            form: {
              type: 'form',
              name: 'chapter',
              clipboard: true,
              fields: {
                title: { type: 'text' },
                sections: {
                  type: 'list',
                  inlined: true,
                  form: {
                    type: 'form',
                    fields: { name: { type: 'text' } }
                  }
                }
              }
            }
          }
        }
      },
      data: {
        chapters: [
          {
            id: 7,
            title: 'Prologue',
            sections: [
              { id: 5, name: 'Opening' },
              { id: 6, name: 'Ending' }
            ]
          }
        ]
      }
    })
    await admin.navigate('/items/1/chapters/0')
    const form = admin.getRouteComponent(isForm)!
    await settle(form)
    await admin.wrapper
      .find('.dito-clipboard .dito-button--copy')
      .trigger('click')
    await flushPromises()
    // Pasted items are new items, which mustn't carry the ids of others:
    expect(getClipboardData('chapter')).toEqual({
      title: 'Prologue',
      sections: [{ name: 'Opening' }, { name: 'Ending' }]
    })
  })

  it('keeps the position of the item that the data is pasted into', async () => {
    const { admin } = await mountForm({
      schema: {
        fields: {
          chapters: {
            type: 'list',
            editable: true,
            orderKey: 'position',
            form: {
              type: 'form',
              clipboard: true,
              fields: { title: { type: 'text' } }
            }
          }
        }
      },
      data: {
        chapters: [
          { id: 1, title: 'One', position: 0 },
          { id: 2, title: 'Two', position: 1 }
        ]
      }
    })
    const openChapter = async (index: number) => {
      await admin.navigate(`/items/1/chapters/${index}`)
      const form = admin.getRouteComponent(isForm)!
      await settle(form)
      return form
    }
    await openChapter(1)
    await admin.wrapper
      .find('.dito-clipboard .dito-button--copy')
      .trigger('click')
    await flushPromises()
    const form = await openChapter(0)
    await admin.wrapper
      .find('.dito-clipboard .dito-button--paste')
      .trigger('click')
    await flushPromises()
    expect(form.data).toMatchObject({ id: 1, title: 'Two', position: 0 })
  })

  it('pastes data in place of the item, keeping its other fields', async () => {
    // The prices are stored by region on the product, and edited as a list:
    const regions = ['europe', 'asia', 'america']
    const regionForm = {
      type: 'form',
      fields: { price: { type: 'number' } }
    }
    const { wrapper, data, dataModel, submit } = await mountForm({
      schema: {
        fields: {
          products: {
            type: 'list',
            inlined: true,
            form: {
              type: 'form',
              name: 'product',
              clipboard: {
                copy: ({
                  clipboardItem: { expectedUpdatedAt, ...item }
                }: SchemaContext) => item
              },
              fields: {
                expectedUpdatedAt: { type: 'value' },
                title: { type: 'text' },
                prices: {
                  type: 'list',
                  inlined: true,
                  forms: Object.fromEntries(
                    regions.map(region => [region, regionForm])
                  ),
                  computeValue: ({ item, value }: SchemaContext) => (
                    value ??
                    regions
                      .filter(region => item[region])
                      .map(region => ({ type: region, ...item[region] }))
                  ),
                  serializeValue: ({
                    value,
                    serializedItem
                  }: SchemaContext) => {
                    for (const { type, ...price } of value) {
                      serializedItem[type] = price
                    }
                  }
                }
              }
            }
          }
        }
      },
      data: {
        products: [
          { id: 1, title: 'Lamp', europe: { price: 3 }, updatedAt: 1 },
          {
            id: 2,
            title: 'Chair',
            asia: { price: 5, discount: 1 },
            america: { price: 7 },
            updatedAt: 2,
            expectedUpdatedAt: 2
          },
          { id: 3, title: 'Desk', europe: { price: 9, discount: 2 } }
        ]
      },
      request: ({ data }) => ({ data })
    })
    // Inlined items only show their buttons when hovered:
    const click = async (index: number, button: string) => {
      const item = wrapper
        .findAll('.dito-schema-inlined')
        .filter(item => item.find('.dito-clipboard').exists())[index]
      await item.trigger('mouseenter')
      await item
        .find(`.dito-clipboard .dito-button--${button}`)
        .trigger('click')
      await flushPromises()
    }
    expect(data.products[1].prices).toEqual([
      { type: 'asia', price: 5, discount: 1 },
      { type: 'america', price: 7 }
    ])
    await click(0, 'copy')
    expect(getClipboardData('product')).toEqual({
      title: 'Lamp',
      europe: { price: 3 }
    })
    // Pasting an item into itself changes nothing that is saved:
    await click(0, 'paste')
    expect(dataModel.isDirty).toBe(false)
    // The item keeps the values of its fields that the copy doesn't hold, and
    // values that `computeValue()` derives are derived from the pasted ones:
    await click(1, 'paste')
    await click(2, 'paste')
    expect(data.products[1]).toEqual({
      id: 2,
      title: 'Lamp',
      europe: { price: 3 },
      prices: [{ type: 'europe', price: 3 }],
      expectedUpdatedAt: 2
    })
    expect(data.products[2].prices).toEqual([{ type: 'europe', price: 3 }])
    expect(dataModel.isDirty).toBe(true)
    data.products[1].prices[0].price = 4
    expect((await submit())!.products).toEqual([
      { id: 1, title: 'Lamp', europe: { price: 3 } },
      { id: 2, title: 'Lamp', europe: { price: 4 }, expectedUpdatedAt: 2 },
      { id: 3, title: 'Lamp', europe: { price: 3 } }
    ])
  })

  describe('forms of items', () => {
    const createForm = (
      name: string | null,
      fields: Fields,
      clipboard: ClipboardConfig = true
    ) => ({
      type: 'form',
      ...(name && { name }),
      clipboard,
      fields
    })

    async function mountNotes({
      name = null,
      // The clipboard of the lists that share their forms, and of `style`:
      clipboard,
      styleClipboard
    }: {
      name?: string | null
      clipboard?: ClipboardConfig
      styleClipboard?: ClipboardConfig
    } = {}) {
      // Lists of several forms that share them, and one of a single form:
      const forms = {
        footnote: createForm(name, { text: { type: 'text' } }),
        style: createForm(null, { color: { type: 'text' } }, styleClipboard)
      }
      const createNotes = () => ({
        type: 'list',
        inlined: true,
        clipboard,
        forms
      })
      const result = await mountForm({
        schema: {
          fields: {
            notes: createNotes(),
            endnotes: createNotes(),
            links: {
              type: 'list',
              inlined: true,
              form: createForm(name, { url: { type: 'text' } })
            }
          }
        },
        data: {
          notes: [
            { id: 1, type: 'footnote', text: 'One' },
            { id: 2, type: 'footnote', text: 'Two' },
            { id: 3, type: 'style', color: 'red' }
          ],
          endnotes: [
            { id: 4, type: 'footnote', text: 'Four' },
            { id: 7, type: 'style', color: 'blue' }
          ],
          links: [
            { id: 5, url: 'https://example.com' },
            { id: 6, url: 'https://example.org' }
          ]
        }
      })
      // Inlined items only show their buttons when hovered:
      const findButton = async (
        dataPath: string,
        index: number,
        button: string
      ) => {
        const item = result
          .findContainer(dataPath)
          .findAll('.dito-schema-inlined')[index]
        await item.trigger('mouseenter')
        return item.find(`.dito-clipboard .dito-button--${button}`)
      }
      const isPasteEnabled = async (dataPath: string, index: number) => {
        const button = await findButton(dataPath, index, 'paste')
        return button.attributes('disabled') === undefined
      }
      return {
        ...result,
        isPasteEnabled,
        async copy(dataPath: string, index: number) {
          await (await findButton(dataPath, index, 'copy')).trigger('click')
          await flushPromises()
        }
      }
    }

    it('pastes copies into the items of lists of the same name', async () => {
      const { copy, isPasteEnabled } = await mountNotes()
      await copy('notes', 0)
      // Items of other forms in the same list too:
      expect(await isPasteEnabled('notes', 1)).toBe(true)
      expect(await isPasteEnabled('notes', 2)).toBe(true)
      expect(await isPasteEnabled('endnotes', 0)).toBe(false)
      expect(await isPasteEnabled('links', 0)).toBe(false)
      await copy('links', 0)
      expect(await isPasteEnabled('links', 1)).toBe(true)
      expect(await isPasteEnabled('notes', 1)).toBe(false)
    })

    it('pastes copies of named forms into all forms of that name', async () => {
      const { copy, isPasteEnabled } = await mountNotes({ name: 'note' })
      await copy('links', 0)
      expect(await isPasteEnabled('notes', 0)).toBe(true)
      expect(await isPasteEnabled('endnotes', 0)).toBe(true)
      expect(await isPasteEnabled('notes', 2)).toBe(false)
    })

    it('pastes copies into lists of the same `clipboard.name`', async () => {
      const { copy, isPasteEnabled } = await mountNotes({
        name: 'note',
        clipboard: { name: 'notes' }
      })
      // The name of the clipboard of the list wins over the form's name:
      await copy('notes', 0)
      expect(await isPasteEnabled('endnotes', 0)).toBe(true)
      expect(await isPasteEnabled('endnotes', 1)).toBe(true)
      expect(await isPasteEnabled('links', 0)).toBe(false)
    })

    it(`pastes copies by the form's own \`clipboard.name\``, async () => {
      const { copy, isPasteEnabled } = await mountNotes({
        clipboard: { name: 'notes' },
        styleClipboard: { name: 'style' }
      })
      await copy('notes', 2)
      expect(await isPasteEnabled('endnotes', 1)).toBe(true)
      expect(await isPasteEnabled('notes', 0)).toBe(false)
      expect(await isPasteEnabled('endnotes', 0)).toBe(false)
    })

    it(`doesn't paste copies without a name`, async () => {
      const { isPasteEnabled } = await mountNotes()
      await copyClipboardData(undefined as any, { text: 'Old' })
      await flushPromises()
      expect(await isPasteEnabled('notes', 0)).toBe(false)
      expect(await isPasteEnabled('links', 0)).toBe(false)
    })
  })

  it('gives the forms of objects their clipboard, not of lists', async () => {
    const form = { type: 'form', fields: { title: { type: 'text' } } }
    const { findContainer } = await mountForm({
      schema: {
        fields: {
          chapters: {
            type: 'list',
            inlined: true,
            clipboard: true,
            fields: { title: { type: 'text' } }
          },
          books: { type: 'list', inlined: true, clipboard: true, form },
          cover: { type: 'object', inlined: true, clipboard: true, form }
        }
      },
      data: {
        chapters: [{ id: 1, title: 'Prologue' }],
        books: [{ id: 2, title: 'Emma' }],
        cover: { title: 'Front' }
      }
    })
    // All show it in the row of their label:
    for (const name of ['chapters', 'books', 'cover']) {
      const container = findContainer(name)
      expect(container.findAll('.dito-clipboard')).toHaveLength(1)
      expect(container.findAll('.dito-label .dito-clipboard')).toHaveLength(1)
    }
  })

  describe('lists', () => {
    const relateAuthor = {
      type: 'select',
      relate: true,
      options: { dataPath: '/authors', label: 'name' }
    }

    const createBooks = (settings?: Schema) => ({
      type: 'list',
      inlined: true,
      creatable: true,
      clipboard: true,
      orderKey: 'position',
      forms: {
        novel: {
          type: 'form',
          fields: { title: { type: 'text' }, author: relateAuthor }
        },
        comic: { type: 'form', fields: { artist: { type: 'text' } } }
      },
      ...settings
    })

    async function mountShelves({
      books,
      shelf,
      magazines
    }: {
      books?: Schema
      shelf?: Schema
      magazines?: Schema
    } = {}) {
      const result = await mountForm({
        schema: {
          fields: {
            authors: {
              type: 'list',
              inlined: true,
              form: {
                type: 'form',
                fields: { name: { type: 'text' } }
              }
            },
            books: createBooks(books),
            // A list of the same name elsewhere, and one of another name:
            shelf: {
              type: 'section',
              nested: true,
              fields: { books: createBooks(shelf) }
            },
            magazines: createBooks(magazines)
          }
        },
        data: {
          authors: [
            { id: 1, name: 'Jane Austen' },
            { id: 2, name: 'Mary Shelley' }
          ],
          books: [
            {
              id: 5,
              type: 'novel',
              title: 'Emma',
              author: { id: 1 },
              position: 0
            },
            { id: 6, type: 'comic', artist: 'Hergé', position: 1 }
          ],
          shelf: {
            books: [{ id: 9, type: 'comic', artist: 'Moebius', position: 0 }]
          },
          magazines: []
        }
      })
      const { findContainer } = result
      const findButton = (dataPath: string, button: string) =>
        findContainer(dataPath).find(`.dito-label .dito-button--${button}`)
      return {
        ...result,
        findButton,
        async click(dataPath: string, button: string) {
          await findButton(dataPath, button).trigger('click')
          await flushPromises()
        }
      }
    }

    it('leaves lists stored in values other than arrays as they are', async () => {
      // Apps may store lists in other values that `computeValue()` converts,
      // e.g. objects by type. Walking them as one item would apply the default
      // form to them:
      const blocks = { article: { title: 'Emma' } }
      const { data, wrapper } = await mountForm({
        schema: {
          clipboard: true,
          fields: {
            blocks: {
              type: 'list',
              forms: {
                article: {
                  type: 'form',
                  fields: { title: { type: 'text' } }
                },
                default: {
                  type: 'form',
                  fields: {
                    targets: {
                      type: 'list',
                      form: {
                        type: 'form',
                        fields: { name: { type: 'text' } }
                      },
                      computeValue: () => ({})
                    }
                  }
                }
              }
            }
          }
        },
        data: { blocks }
      })
      expect(data.blocks).toEqual(blocks)
      await wrapper.find('.dito-clipboard .dito-button--copy').trigger('click')
      await flushPromises()
      expect(getClipboardData('items')).toEqual({ blocks })
      await wrapper.find('.dito-clipboard .dito-button--paste').trigger('click')
      await flushPromises()
      expect(data.blocks).toEqual(blocks)
    })

    it('copies the items and pastes them in place of the items of lists of the same name', async () => {
      const { click, data, dataModel } = await mountShelves()
      await click('books', 'copy')
      expect(getClipboardData('books', 'list')).toEqual({
        items: [
          {
            type: 'novel',
            title: 'Emma',
            author: { $label: 'Jane Austen' },
            position: 0
          },
          { type: 'comic', artist: 'Hergé', position: 1 }
        ]
      })
      await click('shelf/books', 'paste')
      // Each item is created with the form of its type:
      expect(data.shelf.books).toEqual([
        {
          type: 'novel',
          title: 'Emma',
          author: { id: 1, name: 'Jane Austen' },
          position: 0
        },
        { type: 'comic', artist: 'Hergé', position: 1 }
      ])
      expect(getNotificationTexts()).toEqual([])
      expect(dataModel.isDirty).toBe(true)
    })

    it('pastes into lists of the same `clipboard.name`', async () => {
      const clipboard = { name: 'publications' }
      const { click, findButton, data } = await mountShelves({
        books: { clipboard },
        magazines: { clipboard }
      })
      await click('books', 'copy')
      expect(
        findButton('shelf/books', 'paste').attributes('disabled')
      ).toBeDefined()
      await click('magazines', 'paste')
      expect(data.magazines).toHaveLength(2)
    })

    it('leaves out the items of forms that the list lacks', async () => {
      const { click, data } = await mountShelves({
        shelf: {
          forms: {
            comic: { type: 'form', fields: { artist: { type: 'text' } } }
          }
        }
      })
      await click('books', 'copy')
      await click('shelf/books', 'paste')
      expect(data.shelf.books).toEqual([
        { type: 'comic', artist: 'Hergé', position: 0 }
      ])
    })

    it('pastes into lists with one item per type', async () => {
      // Each form is creatable only while the list has no item of its type:
      const createForm = (type: string, fields: Schema) => ({
        type: 'form',
        creatable: ({ value }: SchemaContext) =>
          value.every((item: Data) => item.type !== type),
        fields
      })
      const { click, data } = await mountShelves({
        shelf: {
          forms: {
            novel: createForm('novel', {
              title: { type: 'text' },
              author: relateAuthor
            }),
            comic: createForm('comic', { artist: { type: 'text' } })
          }
        }
      })
      await click('books', 'copy')
      await click('shelf/books', 'paste')
      expect(data.shelf.books).toEqual([
        {
          type: 'novel',
          title: 'Emma',
          author: { id: 1, name: 'Jane Austen' },
          position: 0
        },
        { type: 'comic', artist: 'Hergé', position: 1 }
      ])
    })

    it(`doesn't paste into lists that aren't creatable`, async () => {
      const { click, findButton } = await mountShelves({
        shelf: { creatable: false }
      })
      await click('books', 'copy')
      expect(
        findButton('books', 'paste').attributes('disabled')
      ).toBeUndefined()
      expect(
        findButton('shelf/books', 'paste').attributes('disabled')
      ).toBeDefined()
    })

    it(`doesn't paste into lists of another name`, async () => {
      const { click, findButton } = await mountShelves()
      await click('books', 'copy')
      expect(
        findButton('shelf/books', 'paste').attributes('disabled')
      ).toBeUndefined()
      expect(
        findButton('magazines', 'paste').attributes('disabled')
      ).toBeDefined()
    })

    it(`doesn't paste lists into forms and uploads, or back`, async () => {
      const { wrapper, findContainer } = await mountForm({
        schema: {
          name: 'book',
          clipboard: true,
          fields: {
            chapters: {
              type: 'list',
              inlined: true,
              creatable: true,
              clipboard: true,
              fields: { title: { type: 'text' } }
            },
            files: { type: 'upload', multiple: true, clipboard: true }
          }
        },
        data: {
          chapters: [{ id: 1, title: 'Prologue' }],
          files: [{ name: 'a.png', size: 1, type: 'image/png', key: 'a.png' }]
        }
      })
      const buttons: Record<string, string> = {
        book: '.dito-schema-header .dito-clipboard',
        chapters: '.dito-label .dito-clipboard',
        files: 'tfoot .dito-clipboard'
      }
      const findButton = (name: string, button: string) => {
        const parent = name === 'book' ? wrapper : findContainer(name)
        return parent.find(`${buttons[name]} .dito-button--${button}`)
      }
      const getPastable = () =>
        Object.keys(buttons).filter(
          name => findButton(name, 'paste').attributes('disabled') === undefined
        )
      for (const name of Object.keys(buttons)) {
        await findButton(name, 'copy').trigger('click')
        await flushPromises()
        expect(getPastable()).toEqual([name])
      }
    })

    describe('of primitives, with `wrapPrimitives`', () => {
      async function mountFonts(fonts: Data[]) {
        const result = await mountForm({
          schema: {
            fields: {
              fonts: {
                type: 'list',
                inlined: true,
                form: {
                  type: 'form',
                  fields: {
                    cuts: {
                      type: 'list',
                      wrapPrimitives: 'name',
                      inlined: true,
                      clipboard: true,
                      creatable: true,
                      draggable: true,
                      deletable: ({ value }: SchemaContext) => value.length > 1,
                      // Lists always show at least one empty cut:
                      computeValue: ({ value }: SchemaContext) =>
                        value.length > 0 ? value : [''],
                      form: {
                        type: 'form',
                        compact: true,
                        fields: { name: { type: 'text' } }
                      }
                    }
                  }
                }
              }
            }
          },
          data: { fonts }
        })
        const findButton = (dataPath: string, button: string) =>
          result
            .findContainer(dataPath)
            .find(`.dito-label .dito-button--${button}`)
        return {
          ...result,
          async click(dataPath: string, button: string) {
            await findButton(dataPath, button).trigger('click')
            await flushPromises()
          }
        }
      }

      it('copies the values and pastes them as values', async () => {
        const { click, data, dataModel, findField } = await mountFonts([
          { id: 1, cuts: ['Regular', 'Bold'] },
          { id: 2, cuts: ['Light'] }
        ])
        await click('fonts/0/cuts', 'copy')
        expect(getClipboardData('cuts', 'list')).toEqual({
          items: [{ name: 'Regular' }, { name: 'Bold' }]
        })
        await click('fonts/1/cuts', 'paste')
        expect(data.fonts[1].cuts).toEqual(['Regular', 'Bold'])
        expect(
          findField('fonts/1/cuts')
            .findAll('input')
            .map(input => input.element.value)
        ).toEqual(['Regular', 'Bold'])
        expect(getNotificationTexts()).toEqual([])
        expect(dataModel.isDirty).toBe(true)
      })

      // Empty text serializes to `null`, as when the form is submitted:
      it('copies and pastes the empty value of empty lists', async () => {
        const { click, data } = await mountFonts([
          { id: 1, cuts: [] },
          { id: 2, cuts: ['Light'] }
        ])
        expect(data.fonts[0].cuts).toEqual([''])
        await click('fonts/0/cuts', 'copy')
        expect(getClipboardData('cuts', 'list')).toEqual({
          items: [{ name: null }]
        })
        await click('fonts/1/cuts', 'paste')
        expect(data.fonts[1].cuts).toEqual([null])
      })
    })

    it('gives lists with their own resource no clipboard', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { findField } = await mountForm({
        schema: {
          fields: {
            chapters: {
              type: 'list',
              resource: { path: 'chapters' },
              clipboard: true,
              form: {
                type: 'form',
                fields: { title: { type: 'text' } }
              }
            }
          }
        },
        data: { title: 'Emma' },
        request: () => ({ data: [{ id: 1, title: 'Prologue' }] })
      })
      expect(findField('chapters').find('.dito-clipboard').exists()).toBe(false)
      expect(warn).toHaveBeenCalledWith(
        `Unsupported 'clipboard' in lists with 'resource': 'chapters'.`
      )
    })
  })

  it('notifies errors of `clipboard.copy()`', async () => {
    const { copyButton } = await mountBookForm({
      copy() {
        throw new Error('Copying failed')
      }
    })
    await copyButton.trigger('click')
    await flushPromises()
    expect(alert).not.toHaveBeenCalled()
    expect(getNotificationTexts().join()).toContain('Copying failed')
  })

  it('notifies errors of `clipboard.paste()`', async () => {
    const { copyButton, pasteButton } = await mountBookForm({
      paste() {
        throw new Error('Pasting failed')
      }
    })
    await copyButton.trigger('click')
    await flushPromises()
    await pasteButton.trigger('click')
    await flushPromises()
    expect(alert).not.toHaveBeenCalled()
    expect(getNotificationTexts().join()).toContain('Pasting failed')
  })

  describe('relations to records outside of the copy', () => {
    const records: Record<string, Data[]> = {
      authors: [
        { id: 1, name: 'Jane Austen' },
        { id: 2, name: 'Mary Shelley' }
      ],
      genres: [
        { id: 10, name: 'Gothic' },
        { id: 11, name: 'Romance' }
      ]
    }

    const relateRecords = (url: string, options: Schema = {}) => ({
      type: 'select',
      relate: true,
      options: {
        data: ({ request }: SchemaContext) => request({ url }),
        label: 'name'
      },
      ...options
    })

    // The genres are in a tab that isn't shown, so their options only load
    // when copying:
    async function mountBookForm({
      data,
      request = null
    }: {
      data: Data
      request?: ((options: { url: string }) => { data: Data[] }) | null
    }) {
      const loadRecords = vi.fn(
        request ?? (({ url }) => ({ data: records[url] }))
      )
      const result = await mountForm({
        schema: {
          name: 'book',
          clipboard: true,
          tabs: {
            main: {
              type: 'tab',
              fields: {
                title: { type: 'text' },
                author: relateRecords('authors'),
                chapters: {
                  type: 'list',
                  inlined: true,
                  form: {
                    type: 'form',
                    fields: {
                      title: { type: 'text' },
                      narrator: relateRecords('authors')
                    }
                  }
                }
              }
            },
            more: {
              type: 'tab',
              fields: {
                genres: relateRecords('genres', {
                  type: 'multiselect',
                  multiple: true
                })
              }
            }
          }
        },
        data,
        request: loadRecords
      })
      const { wrapper } = result
      return {
        ...result,
        loadRecords,
        async copy() {
          await wrapper
            .find('.dito-clipboard .dito-button--copy')
            .trigger('click')
          await flushPromises()
        },
        async paste() {
          await wrapper
            .find('.dito-clipboard .dito-button--paste')
            .trigger('click')
          await flushPromises()
        }
      }
    }

    const book = {
      title: 'Northanger Abbey',
      author: { id: 1 },
      chapters: [{ id: 5, title: 'One', narrator: { id: 2 } }],
      genres: [{ id: 10 }, { id: 11 }]
    }

    it('copies the labels of the related records instead of ids', async () => {
      const { copy, loadRecords } = await mountBookForm({ data: book })
      expect(loadRecords).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: 'genres' })
      )
      await copy()
      expect(getClipboardData('book')).toEqual({
        title: 'Northanger Abbey',
        author: { $label: 'Jane Austen' },
        chapters: [{ title: 'One', narrator: { $label: 'Mary Shelley' } }],
        genres: [{ $label: 'Gothic' }, { $label: 'Romance' }]
      })
    })

    it('keeps the temporary ids of relations inside the copy', async () => {
      const { wrapper } = await mountForm({
        schema: {
          name: 'book',
          clipboard: true,
          fields: {
            authors: {
              type: 'list',
              inlined: true,
              form: { type: 'form', fields: { name: { type: 'text' } } }
            },
            mainAuthor: {
              type: 'select',
              relate: true,
              options: { dataPath: 'authors', label: 'name' }
            },
            publisher: {
              type: 'select',
              relate: true,
              options: {
                data: [{ id: 30, name: 'Hogarth Press' }],
                label: 'name'
              }
            }
          }
        },
        data: {
          authors: [{ id: 7, name: 'Jane Austen' }],
          mainAuthor: { id: 7 },
          publisher: { id: 30 }
        }
      })
      await wrapper.find('.dito-clipboard .dito-button--copy').trigger('click')
      await flushPromises()
      const clipboardData = getClipboardData('book')
      expect(clipboardData).toEqual({
        authors: [{ id: expect.stringMatching(/^@\d+$/), name: 'Jane Austen' }],
        mainAuthor: { id: clipboardData!.authors[0].id },
        publisher: { $label: 'Hogarth Press' }
      })
    })

    it('resolves labels ignoring case and whitespace', async () => {
      // Another admin, with other ids for the same records:
      const { paste, data } = await mountBookForm({
        data: { title: '', author: null, chapters: [], genres: [] },
        request: ({ url }) => ({
          data: records[url].map(({ id, name }) => ({ id: id + 100, name }))
        })
      })
      await copyClipboardData('book', {
        title: 'Frankenstein',
        author: { $label: '  mary   SHELLEY ' },
        chapters: [{ title: 'One', narrator: { $label: 'jane austen' } }],
        genres: [{ $label: 'GOTHIC' }]
      })
      await paste()
      expect(data.author).toEqual({ id: 102, name: 'Mary Shelley' })
      expect(data.chapters[0].narrator).toEqual({
        id: 101,
        name: 'Jane Austen'
      })
      expect(data.genres).toEqual([{ id: 110, name: 'Gothic' }])
      expect(getNotificationTexts()).toEqual([])
    })

    it('pastes `null` for unmatched and ambiguous labels', async () => {
      const { paste, data } = await mountBookForm({
        data: book,
        request: ({ url }) => ({
          data: [...records[url], { id: 3, name: 'Mary Shelley' }]
        })
      })
      await copyClipboardData('book', {
        author: { $label: 'Mary Shelley' },
        chapters: [{ title: 'One', narrator: { $label: 'Ann Radcliffe' } }]
      })
      await paste()
      expect(data.author).toBe(null)
      expect(data.chapters[0].narrator).toBe(null)
      expect(getNotificationTexts().join()).toContain(
        `Not found when pasting: Author 'Mary Shelley', Narrator 'Ann Radcliffe'`
      )
    })

    it('keeps the matched records of multiple relations', async () => {
      const { paste, data } = await mountBookForm({ data: book })
      await copyClipboardData('book', {
        genres: [{ $label: 'Romance' }, { $label: 'Satire' }]
      })
      await paste()
      expect(data.genres).toEqual([{ id: 11, name: 'Romance' }])
      expect(getNotificationTexts().join()).toContain(
        `Not found when pasting: Genres 'Satire'`
      )
    })

    it('pastes copied relations back within the same admin', async () => {
      const { copy, paste, data, dataModel } = await mountBookForm({
        data: book
      })
      await copy()
      data.author = { id: 2 }
      data.genres = []
      await paste()
      expect(data.author).toMatchObject({ id: 1 })
      expect(data.chapters).toMatchObject([
        { title: 'One', narrator: { id: 2 } }
      ])
      expect(data.genres).toMatchObject([{ id: 10 }, { id: 11 }])
      expect(getNotificationTexts()).toEqual([])
      expect(dataModel.isDirty).toBe(true)
    })
  })
})
