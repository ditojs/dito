import { vi } from 'vitest'
import { flushPromises, type DOMWrapper } from '@vue/test-utils'
import type { Editor } from '@tiptap/core'
import {
  mountSchema,
  mountForm,
  enterValue,
  type Admin
} from '../test/mount.ts'
import type { SchemaContext } from '../schema/index.ts'

function getButtonLabels(field: DOMWrapper<Element>) {
  return field
    .findAll('.dito-buttons--toolbar button')
    .map(button => button.attributes('aria-label')!)
}

async function clickButton(field: DOMWrapper<Element>, label: string) {
  await field
    .find(`.dito-buttons--toolbar button[aria-label="${label}"]`)
    .trigger('click')
  await flushPromises()
}

// Drags the resize `handle` with the pointer from `startY` to `endY`.
async function dragResizeHandle(
  handle: DOMWrapper<Element>,
  startY: number,
  endY: number
) {
  const options = { pointerId: 1, button: 0 }
  await handle.trigger('pointerdown', { ...options, clientY: startY })
  await handle.trigger('pointermove', { ...options, clientY: endY })
  await handle.trigger('pointerup', { ...options, clientY: endY })
}

describe('DitoMarkupType', () => {
  it('displays the value in the editor', async () => {
    const { findField } = await mountSchema({
      schema: { fields: { body: { type: 'markup' } } },
      data: { body: '<p>Call me <strong>Ishmael</strong>.</p>' }
    })
    expect(findField('body').find('.ProseMirror').html()).toContain(
      '<p>Call me Ishmael.</p>'
    )
  })

  it('renders the toolbar buttons of the enabled marks and nodes', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          body: {
            type: 'markup',
            marks: { bold: true, italic: true, link: true },
            nodes: { heading: [1, 2], bulletList: true },
            tools: { history: true }
          }
        }
      }
    })
    expect(getButtonLabels(findField('body'))).toEqual([
      'Bold',
      'Italic',
      'Link',
      'Heading 1',
      'Heading 2',
      'Bullet List',
      'Undo',
      'Redo'
    ])
  })

  it('applies marks to the selection and writes the value', async () => {
    const { findField, getComponent, data } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', marks: { bold: true } } }
      },
      data: { body: '<p>Emma</p>' }
    })
    const field = findField('body')
    getComponent('body')!.editor.commands.selectAll()
    await clickButton(field, 'Bold')
    await vi.waitFor(() =>
      expect(data.body).toBe('<p><strong>Emma</strong></p>')
    )
    expect(
      field.find('button[aria-label="Bold"]').attributes('aria-pressed')
    ).toBe('true')
  })

  it('formats blocks as headings of the enabled levels', async () => {
    const { findField, getComponent, data } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', nodes: { heading: [2] } } }
      },
      data: { body: '<p>Chapter One</p>' }
    })
    getComponent('body')!.editor.commands.selectAll()
    await clickButton(findField('body'), 'Heading 2')
    await vi.waitFor(() => expect(data.body).toBe('<h2>Chapter One</h2>'))
  })

  it('updates the editor when the value changes', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: { fields: { body: { type: 'markup' } } },
      data: { body: '<p>Emma</p>' }
    })
    data.body = '<p>Persuasion</p>'
    await settle()
    expect(findField('body').find('.ProseMirror').text()).toBe('Persuasion')
  })

  it('stores single paragraphs without `<p>` with `hardBreak`', async () => {
    const { getComponent, data } = await mountSchema({
      schema: {
        fields: {
          caption: { type: 'markup', hardBreak: true, marks: { bold: true } }
        }
      },
      data: { caption: 'Emma' }
    })
    const { editor } = getComponent('caption')!
    expect(editor.getHTML()).toBe('<p>Emma</p>')
    editor.chain().selectAll().toggleBold().run()
    await vi.waitFor(() => expect(data.caption).toBe('<strong>Emma</strong>'))
  })

  it('stores empty documents as `null`', async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: {
        fields: {
          body: { type: 'markup', nodes: { heading: [1] } },
          caption: { type: 'markup', hardBreak: true }
        }
      },
      data: { body: '<h1>Emma</h1>', caption: 'Emma' }
    })
    getComponent('body')!.editor.commands.clearContent(true)
    getComponent('caption')!.editor.commands.clearContent(true)
    await settle()
    expect(data).toMatchObject({ body: null, caption: null })
  })

  it('stores empty documents as empty strings with `nullable: false`', async () => {
    const { getComponent, data, submit } = await mountForm({
      schema: {
        fields: {
          body: { type: 'markup', nullable: false },
          note: { type: 'markup', nullable: false }
        }
      },
      data: { body: '<p>Emma</p>' },
      request: ({ data }) => ({ data })
    })
    expect(data.note).toBe('')
    getComponent('body')!.editor.commands.clearContent(true)
    expect(await submit()).toMatchObject({ body: '', note: '' })
  })

  it('updates the editor after edits that leave it empty', async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', nodes: { heading: [1] } } }
      }
    })
    const { editor } = getComponent('body')!
    editor.commands.toggleHeading({ level: 1 })
    await settle()
    expect(data.body).toBe(null)
    data.body = '<h1>Emma</h1>'
    await settle()
    expect(editor.getHTML()).toBe('<h1>Emma</h1>')
  })

  it(`doesn't allow editing disabled fields`, async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: {
        fields: {
          isLocked: { type: 'checkbox' },
          body: {
            type: 'markup',
            disabled: ({ item }: SchemaContext) => item.isLocked
          }
        }
      },
      data: { isLocked: true, body: '<p>Emma</p>' }
    })
    expect(getComponent('body')!.editor.isEditable).toBe(false)
    data.isLocked = false
    await settle()
    expect(getComponent('body')!.editor.isEditable).toBe(true)
  })

  it('emits change once the editor is blurred', async () => {
    const onChange = vi.fn()
    const { getComponent, data } = await mountForm({
      schema: {
        fields: {
          body: { type: 'markup', marks: { italic: true }, onChange }
        }
      },
      data: { body: '<p>Emma</p>' }
    })
    const { editor } = getComponent('body')!
    editor.commands.focus()
    editor.chain().selectAll().toggleItalic().run()
    editor.commands.blur()
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
    expect(data.body).toBe('<p><em>Emma</em></p>')
  })

  // Edits that don't blur the editor, e.g. links applied through the dialog:
  it('submits edits made right before saving', async () => {
    const { getComponent, submit } = await mountForm({
      schema: { fields: { body: { type: 'markup' } } },
      data: { body: '<p>Emma</p>' },
      request: ({ data }) => ({ data })
    })
    getComponent('body')!.editor.commands.setContent('<p>Emma!</p>', {
      emitUpdate: true
    })
    expect(await submit()).toMatchObject({ body: '<p>Emma!</p>' })
  })

  it('applies subscript with `marks.subscript`', async () => {
    const { findField, getComponent, data } = await mountSchema({
      schema: {
        fields: { formula: { type: 'markup', marks: { subscript: true } } }
      },
      data: { formula: '<p>H2O</p>' }
    })
    getComponent('formula')!.editor.commands.selectAll()
    await clickButton(findField('formula'), 'Subscript')
    await vi.waitFor(() => expect(data.formula).toBe('<p><sub>H2O</sub></p>'))
  })

  it('applies superscript with `marks.superscript`', async () => {
    const { findField, getComponent, data } = await mountSchema({
      schema: {
        fields: {
          formula: { type: 'markup', marks: { superscript: true } }
        }
      },
      data: { formula: '<p>E=mc2</p>' }
    })
    getComponent('formula')!.editor.commands.selectAll()
    await clickButton(findField('formula'), 'Superscript')
    await vi.waitFor(() => expect(data.formula).toBe('<p><sup>E=mc2</sup></p>'))
  })

  it('passes `autofocus` and `enableRules` to the editor', async () => {
    const { getComponent } = await mountSchema({
      schema: {
        fields: {
          body: { type: 'markup' },
          notes: {
            type: 'markup',
            autofocus: true,
            enableRules: { input: true, paste: false }
          }
        }
      }
    })
    const { options: bodyOptions } = getComponent('body')!.editor
    expect(bodyOptions.autofocus).toBe(false)
    expect(bodyOptions.enableInputRules).toBe(false)
    expect(bodyOptions.enablePasteRules).toBe(false)
    const { options: notesOptions } = getComponent('notes')!.editor
    expect(notesOptions.autofocus).toBe(true)
    expect(notesOptions.enableInputRules).toBe(true)
    expect(notesOptions.enablePasteRules).toBe(false)
  })

  it('clears the editor when the value becomes null with `hardBreak`', async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: { fields: { caption: { type: 'markup', hardBreak: true } } },
      data: { caption: 'Emma' }
    })
    data.caption = null
    await settle()
    expect(getComponent('caption')!.editor.getText()).toBe('')
  })

  it(`doesn't submit forms with the toolbar buttons`, async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', marks: { bold: true } } }
      }
    })
    const types = findField('body')
      .findAll('.dito-buttons--toolbar button')
      .map(button => button.attributes('type'))
    expect(types).toEqual(['button'])
  })

  it('resizes the editor by dragging and with the arrow keys', async () => {
    const { findField, settle } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', resizable: true } }
      }
    })
    const field = findField('body')
    // happy-dom doesn't lay out, so the editor gets a height to start from:
    const editor = field.find<HTMLElement>('.dito-markup-editor').element
    editor.style.height = '100px'
    editor.style.fontSize = '10px'
    const handle = field.find('.dito-resize')
    await dragResizeHandle(handle, 50, 80)
    await settle()
    expect(editor.style.height).toBe('130px')
    await handle.trigger('keydown', { key: 'ArrowUp' })
    await settle()
    expect(editor.style.height).toBe('120px')
  })

  describe('links', () => {
    const schema = {
      fields: { body: { type: 'markup', marks: { link: true } } }
    }

    // Clicks the link button and returns the wrapper of the dialog it opens.
    async function openLinkDialog(admin: Admin, field: DOMWrapper<Element>) {
      await clickButton(field, 'Link')
      await vi.waitFor(() => {
        if (!admin.wrapper.find('.dito-dialog').exists()) {
          throw new Error('No dialog yet')
        }
      })
      return admin.wrapper.find('.dito-dialog')
    }

    async function clickDialogButton(
      dialog: DOMWrapper<Element>,
      label: string
    ) {
      await dialog.find(`button[aria-label="${label}"]`).trigger('click')
      await flushPromises()
    }

    async function mountLinkSchema(body: string) {
      const result = await mountSchema({ schema, data: { body } })
      result.getComponent('body')!.editor.commands.selectAll()
      return result
    }

    it('adds links and prefixes them with `https://`', async () => {
      const { admin, findField, data } = await mountLinkSchema('<p>Emma</p>')
      const dialog = await openLinkDialog(admin, findField('body'))
      await enterValue(dialog.find('input[name="href"]'), 'example.com')
      await enterValue(dialog.find('input[name="title"]'), 'Novel')
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() =>
        expect(data.body).toBe(
          '<p><a href="https://example.com" title="Novel">Emma</a></p>'
        )
      )
    })

    it('keeps the protocol of links that are valid URLs', async () => {
      const { admin, findField, data } = await mountLinkSchema('<p>Emma</p>')
      const dialog = await openLinkDialog(admin, findField('body'))
      await enterValue(
        dialog.find('input[name="href"]'),
        'mailto:emma@example.com'
      )
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() =>
        expect(data.body).toBe(
          '<p><a href="mailto:emma@example.com">Emma</a></p>'
        )
      )
    })

    it('keeps links that are paths within the site', async () => {
      const { admin, findField, data } = await mountLinkSchema('<p>Emma</p>')
      const dialog = await openLinkDialog(admin, findField('body'))
      await enterValue(dialog.find('input[name="href"]'), '/typefaces/emma')
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() =>
        expect(data.body).toBe('<p><a href="/typefaces/emma">Emma</a></p>')
      )
    })

    it('edits the attributes of existing links', async () => {
      const { admin, findField, data } = await mountLinkSchema(
        '<p><a href="https://example.com" title="Old">Emma</a></p>'
      )
      const dialog = await openLinkDialog(admin, findField('body'))
      expect(
        dialog.find<HTMLInputElement>('input[name="href"]').element.value
      ).toBe(
        'https://example.com'
      )
      expect(
        dialog.find<HTMLInputElement>('input[name="title"]').element.value
      ).toBe('Old')
      await enterValue(dialog.find('input[name="title"]'), 'New')
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() =>
        expect(data.body).toBe(
          '<p><a href="https://example.com" title="New">Emma</a></p>'
        )
      )
    })

    it.each([
      '<a href="https://example.com/?a=1&amp;b=2" title="Novel">Emma</a>',
      '<a href="http://example.com" title="">Emma</a>',
      '<a href="/typefaces/emma">Emma</a>',
      '<a href="emma.html">Emma</a>',
      '<a href="1815">Emma</a>',
      '<a href="../books/emma?page=2">Emma</a>',
      '<a href="//example.com/emma">Emma</a>',
      '<a href="#chapter-1">Emma</a>',
      '<a href="mailto:emma@example.com">Emma</a>',
      '<a href="tel:+41441234567">Emma</a>'
    ])('keeps the HTML of %s', async link => {
      const { getComponent, data } = await mountLinkSchema(`<p>${link}</p>`)
      getComponent('body')!.editor.commands.insertContentAt(1, 'By ')
      await vi.waitFor(() => expect(data.body).toBe(`<p>By ${link}</p>`))
    })

    it.each([
      {},
      { disabled: true },
      { readonly: true }
    ])('only shows the text of links to scripts with %o', async options => {
      const body = '<p>By <a href="javascript:void(0)">Emma</a></p>'
      const { findField, data, settle } = await mountSchema({
        schema: { fields: { body: { ...schema.fields.body, ...options } } },
        data: { body }
      })
      const editor = findField('body').find('.ProseMirror')
      expect(editor.element.innerHTML).toBe('<p>By Emma</p>')
      // Also when the value changes, which stays as it is until it's edited:
      data.body = body.replace('By', 'For')
      await settle()
      expect(editor.element.innerHTML).toBe('<p>For Emma</p>')
      expect(data.body).toBe(body.replace('By', 'For'))
    })

    it('only pastes the text of links to scripts', async () => {
      const { getComponent, data } = await mountLinkSchema('<p>Emma</p>')
      getComponent('body')!.editor.view.pasteHTML(
        '<a href="javascript:void(0)">Persuasion</a> and ' +
        '<a href="https://example.com">Emma</a>'
      )
      await vi.waitFor(() =>
        expect(data.body).toBe(
          '<p>Persuasion and <a href="https://example.com">Emma</a></p>'
        )
      )
    })

    it('removes links with the remove button', async () => {
      const { admin, findField, data } = await mountLinkSchema(
        '<p><a href="https://example.com">Emma</a></p>'
      )
      const dialog = await openLinkDialog(admin, findField('body'))
      await clickDialogButton(dialog, 'Remove')
      await vi.waitFor(() => expect(data.body).toBe('<p>Emma</p>'))
    })

    it('removes the link when applied without a URL', async () => {
      const { admin, findField, data } = await mountLinkSchema(
        '<p><a href="https://example.com">Emma</a></p>'
      )
      const dialog = await openLinkDialog(admin, findField('body'))
      await enterValue(dialog.find('input[name="href"]'), '')
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() => expect(data.body).toBe('<p>Emma</p>'))
    })

    it('returns the focus to the editor at its selection', async () => {
      const { admin, findField, getComponent, data } = await mountSchema({
        schema,
        data: { body: '<p>Call me Ishmael.</p>' }
      })
      const { editor } = getComponent('body')!
      // Select "Ishmael", and focus the button like clicking it does:
      editor.commands.setTextSelection({ from: 9, to: 16 })
      const field = findField('body')
      field.find<HTMLElement>('button[aria-label="Link"]').element.focus()
      const dialog = await openLinkDialog(admin, field)
      await enterValue(dialog.find('input[name="href"]'), 'example.com')
      await dialog.find('form').trigger('submit')
      await vi.waitFor(() => {
        expect(admin.wrapper.find('.dito-dialog').exists()).toBe(false)
        expect(document.activeElement).toBe(editor.view.dom)
      })
      expect(data.body).toBe(
        '<p>Call me <a href="https://example.com">Ishmael</a>.</p>'
      )
      expect(editor.state.selection).toMatchObject({ from: 9, to: 16 })
    })

    it('keeps links when the dialog is cancelled', async () => {
      const { admin, findField, getComponent, settle } = await mountLinkSchema(
        '<p><a href="https://example.com">Emma</a></p>'
      )
      const dialog = await openLinkDialog(admin, findField('body'))
      await clickDialogButton(dialog, 'Cancel')
      await settle()
      expect(admin.wrapper.find('.dito-dialog').exists()).toBe(false)
      expect(getComponent('body')!.editor.getHTML()).toBe(
        '<p><a href="https://example.com">Emma</a></p>'
      )
    })
  })

  it('applies the enabled marks through the toolbar', async () => {
    const marks = ['underline', 'strike', 'small', 'code']
    const { findField, getComponent } = await mountSchema({
      schema: {
        fields: {
          body: {
            type: 'markup',
            marks: Object.fromEntries(marks.map(mark => [mark, true]))
          }
        }
      }
    })
    const field = findField('body')
    const { editor } = getComponent('body')!
    const results: Record<string, string> = {}
    for (const label of getButtonLabels(field)) {
      editor.commands.setContent('<p>Emma</p>')
      editor.commands.selectAll()
      await clickButton(field, label)
      results[label] = editor.getHTML()
    }
    expect(results).toEqual({
      Underline: '<p><u>Emma</u></p>',
      Strike: '<p><s>Emma</s></p>',
      Small: '<p><small>Emma</small></p>',
      Code: '<p><code>Emma</code></p>'
    })
  })

  it('parses, sets and unsets `<small>` with `marks.small`', async () => {
    const { getComponent } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', marks: { small: true } } }
      },
      data: { body: '<p><small>Emma</small></p>' }
    })
    const { editor } = getComponent('body')!
    editor.commands.selectAll()
    expect(editor.isActive('small')).toBe(true)
    editor.commands.unsetSmall()
    expect(editor.getHTML()).toBe('<p>Emma</p>')
    editor.commands.setSmall()
    expect(editor.getHTML()).toBe('<p><small>Emma</small></p>')
  })

  it('formats blocks with the enabled list and block nodes', async () => {
    const nodes = ['bulletList', 'orderedList', 'blockquote', 'codeBlock']
    const { findField, getComponent } = await mountSchema({
      schema: {
        fields: {
          body: {
            type: 'markup',
            nodes: Object.fromEntries(nodes.map(node => [node, true]))
          }
        }
      },
      data: { body: '<p>Emma</p>' }
    })
    const field = findField('body')
    const { editor } = getComponent('body')!
    const results: Record<string, string> = {}
    for (const label of getButtonLabels(field)) {
      editor.commands.setContent('<p>Emma</p>')
      editor.commands.selectAll()
      await clickButton(field, label)
      results[label] = editor.getHTML()
    }
    expect(results).toEqual({
      'Bullet List': '<ul><li><p>Emma</p></li></ul>',
      'Ordered List': '<ol><li><p>Emma</p></li></ol>',
      'Blockquote': '<blockquote><p>Emma</p></blockquote>',
      'Code Block': '<pre><code>Emma</code></pre>'
    })
  })

  it('leaves headings out with `nodes.heading: false`', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: {
          body: { type: 'markup', nodes: { heading: false, bulletList: true } }
        }
      },
      data: { body: '<h1>Loomings</h1>' }
    })
    const field = findField('body')
    expect(getButtonLabels(field)).toHaveLength(1)
    expect(field.find('.ProseMirror h1').exists()).toBe(false)
  })

  it('supports all heading levels with `nodes.heading: true`', async () => {
    const { getComponent } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', nodes: { heading: true } } }
      },
      data: { body: '<h2>Emma</h2>' }
    })
    expect(getComponent('body')!.editor.getHTML()).toBe('<h2>Emma</h2>')
  })

  it('sets paragraphs with the paragraph button', async () => {
    const { findField, getComponent, data } = await mountSchema({
      schema: {
        fields: {
          body: {
            type: 'markup',
            nodes: { paragraph: true, heading: [1] }
          }
        }
      },
      data: { body: '<h1>Emma</h1>' }
    })
    getComponent('body')!.editor.commands.selectAll()
    await clickButton(findField('body'), 'Paragraph')
    await vi.waitFor(() => expect(data.body).toBe('<p>Emma</p>'))
  })

  it('parses horizontal rules with `nodes.horizontalRule`', async () => {
    const { getComponent } = await mountSchema({
      schema: {
        fields: {
          body: { type: 'markup', nodes: { horizontalRule: true } }
        }
      },
      data: { body: '<p>Emma</p><hr><p>Persuasion</p>' }
    })
    expect(getComponent('body')!.editor.getHTML()).toBe(
      '<p>Emma</p><hr><p>Persuasion</p>'
    )
  })

  it('undoes and redoes edits with the history buttons', async () => {
    const { findField, getComponent } = await mountForm({
      schema: {
        fields: { body: { type: 'markup', tools: { history: true } } }
      },
      data: { body: '<p>Emma</p>' }
    })
    const field = findField('body')
    const { editor } = getComponent('body')!
    editor.chain().focus('end').insertContent('!').run()
    expect(editor.getText()).toBe('Emma!')
    await clickButton(field, 'Undo')
    expect(editor.getText()).toBe('Emma')
    await clickButton(field, 'Redo')
    expect(editor.getText()).toBe('Emma!')
  })

  it('adds footnotes with `tools.footnotes`', async () => {
    const { findField, getComponent } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', tools: { footnotes: true } } }
      },
      data: { body: '<p>Emma</p>' }
    })
    const { editor } = getComponent('body')!
    editor.commands.focus('end')
    await clickButton(findField('body'), 'Footnotes')
    const html = editor.getHTML()
    expect(html).toContain('<p>Emma<sup id="fnref:1"><a class="footnote-ref"')
    expect(html).toContain('<ol class="footnotes"><li id="fn:1"')
  })

  it('clears the editor when the value becomes null', async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: { fields: { body: { type: 'markup' } } },
      data: { body: '<p>Emma</p>' }
    })
    data.body = null
    await settle()
    expect(getComponent('body')!.editor.getHTML()).toBe('<p></p>')
  })

  it('focuses the editor', async () => {
    const focus = vi.fn()
    const blur = vi.fn()
    const { getComponent, focusField } = await mountSchema({
      schema: {
        fields: { body: { type: 'markup', onFocus: focus, onBlur: blur } }
      }
    })
    const component = getComponent('body')!
    await focusField('body')
    await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce())
    expect(component.editor.isFocused).toBe(true)
    component.editor.commands.blur()
    await flushPromises()
    expect(component.editor.isFocused).toBe(false)
    expect(blur).toHaveBeenCalledOnce()
  })

  describe('hard breaks', () => {
    // Presses `key` in the editor, as the browser does.
    function pressKey(
      editor: Editor,
      key: string,
      options: KeyboardEventInit = {}
    ) {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...options
      })
      editor.view.dom.dispatchEvent(event)
    }

    it('inserts hard breaks with Shift-Enter', async () => {
      const { getComponent } = await mountSchema({
        schema: { fields: { body: { type: 'markup' } } },
        data: { body: '<p>Emma</p>' }
      })
      const { editor } = getComponent('body')!
      editor.commands.focus('end')
      pressKey(editor, 'Enter', { shiftKey: true })
      expect(editor.getHTML()).toBe('<p>Emma<br></p>')
    })

    it('inserts hard breaks with Enter with `hardBreak`', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: { caption: { type: 'markup', hardBreak: true } }
        },
        data: { caption: 'Emma' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus('end')
      pressKey(editor, 'Enter')
      expect(editor.getHTML()).toBe('<p>Emma<br></p>')
    })

    it('pastes paragraphs as lines with `hardBreak`', async () => {
      const { getComponent, data } = await mountSchema({
        schema: {
          fields: {
            caption: { type: 'markup', hardBreak: true, marks: { bold: true } }
          }
        },
        data: { caption: '' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus()
      editor.view.pasteHTML('<p>Emma</p><p><strong>Persuasion</strong></p>')
      expect(editor.getHTML()).toBe(
        '<p>Emma<br><strong>Persuasion</strong></p>'
      )
      await vi.waitFor(() =>
        expect(data.caption).toBe('Emma<br><strong>Persuasion</strong>')
      )
    })

    it('pastes into the existing line with `hardBreak`', async () => {
      const { getComponent, data } = await mountSchema({
        schema: {
          fields: { caption: { type: 'markup', hardBreak: true } }
        },
        data: { caption: 'Emma' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus('end')
      editor.view.pasteHTML('<p>, Persuasion</p>')
      await vi.waitFor(() => expect(data.caption).toBe('Emma, Persuasion'))
    })

    it('pastes inline content into the line with `hardBreak`', async () => {
      const { getComponent, data } = await mountSchema({
        schema: {
          fields: {
            caption: { type: 'markup', hardBreak: true, marks: { bold: true } }
          }
        },
        data: { caption: 'Emma' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus('end')
      editor.view.pasteHTML(', <strong>Persuasion</strong>')
      await vi.waitFor(() =>
        expect(data.caption).toBe('Emma, <strong>Persuasion</strong>')
      )
    })

    it('keeps empty lines when pasting paragraphs with `hardBreak`', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: { caption: { type: 'markup', hardBreak: true } }
        },
        data: { caption: '' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus()
      editor.view.pasteHTML('<p></p><p>Emma</p>')
      expect(editor.getHTML()).toBe('<p><br>Emma</p>')
    })

    it('pastes the text of block nodes as lines with `hardBreak`', async () => {
      const { getComponent } = await mountSchema({
        schema: {
          fields: {
            caption: {
              type: 'markup',
              hardBreak: true,
              nodes: { blockquote: true }
            }
          }
        },
        data: { caption: '' }
      })
      const { editor } = getComponent('caption')!
      editor.commands.focus()
      editor.view.pasteHTML(
        '<p>Emma</p><blockquote><p>Persuasion</p></blockquote>'
      )
      expect(() => editor.state.doc.check()).not.toThrow()
      expect(editor.getHTML()).toBe('<p>Emma<br>Persuasion</p>')
    })
  })
})
