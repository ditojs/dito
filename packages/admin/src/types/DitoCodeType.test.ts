import { vi } from 'vitest'
import type { DOMWrapper } from '@vue/test-utils'
import { mountSchema, mountForm } from '../test/mount.ts'
import type { SchemaContext } from '../schema/index.ts'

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

describe('DitoCodeType', () => {
  it('displays the value in the editor with the number of `lines`', async () => {
    const { findField } = await mountSchema({
      schema: {
        fields: { snippet: { type: 'code', lines: 8 } }
      },
      data: { snippet: 'const a = 1' }
    })
    const field = findField('snippet')
    expect(field.find('textarea').element.value).toBe('const a = 1')
    expect(field.attributes('style')).toMatch(/--lines: 8/)
  })

  it('writes edits into the data, and emits change once blurred', async () => {
    const onInput = vi.fn()
    const onChange = vi.fn()
    const { findField, data } = await mountSchema({
      schema: { fields: { snippet: { type: 'code', onInput, onChange } } },
      data: { snippet: 'const a = 1' }
    })
    const textarea = findField('snippet').find('textarea')
    await textarea.trigger('focus')
    await textarea.setValue('const a = 2')
    // The editor reports its updates asynchronously:
    await vi.waitFor(() => expect(data.snippet).toBe('const a = 2'))
    await vi.waitFor(() => expect(onInput).toHaveBeenCalled())
    expect(onChange).not.toHaveBeenCalled()
    await textarea.trigger('blur')
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
  })

  it('sends trimmed values with `trim`', async () => {
    const { submit } = await mountForm({
      schema: { fields: { snippet: { type: 'code', trim: true } } },
      data: { snippet: '\n const a = 1 \n' },
      request: ({ data }) => ({ data })
    })
    expect(await submit()).toMatchObject({ snippet: 'const a = 1' })
  })

  it('updates the editor when the value changes', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: { fields: { snippet: { type: 'code' } } },
      data: { snippet: 'a' }
    })
    data.snippet = null
    await settle()
    expect(findField('snippet').find('textarea').element.value).toBe('')
  })

  it('keeps null values clean when the editor mounts', async () => {
    const { data, dataModel, settle } = await mountSchema({
      schema: { fields: { snippet: { type: 'code' } } },
      data: { snippet: null }
    })
    // The editor reports its initial updates after a timeout:
    await new Promise(resolve => setTimeout(resolve, 10))
    await settle()
    expect(data.snippet).toBe(null)
    expect(dataModel.isDirty).toBe(false)
  })

  it('stores empty code as `null`, and as empty strings with `nullable: false`', async () => {
    const { findField, data, submit } = await mountForm({
      schema: {
        fields: {
          snippet: { type: 'code' },
          script: { type: 'code', nullable: false },
          style: { type: 'code', nullable: false },
          query: { type: 'code', nullable: () => false }
        }
      },
      data: { snippet: 'a', script: 'b', query: 'c' },
      request: ({ data }) => ({ data })
    })
    await findField('snippet').find('textarea').setValue('')
    await findField('script').find('textarea').setValue('')
    await findField('query').find('textarea').setValue('')
    // The editor reports its updates asynchronously:
    await vi.waitFor(() =>
      expect(data).toMatchObject({ snippet: '', script: '', query: '' })
    )
    expect(await submit()).toMatchObject({
      snippet: null,
      script: '',
      style: '',
      query: ''
    })
  })

  it('makes the editor readonly for disabled fields', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: {
        fields: {
          isLocked: { type: 'checkbox' },
          snippet: {
            type: 'code',
            disabled: ({ item }: SchemaContext) => item.isLocked
          }
        }
      },
      data: { isLocked: true, snippet: 'a' }
    })
    const textarea = () => findField('snippet').find('textarea')
    expect(textarea().attributes('readonly')).toBeDefined()
    data.isLocked = false
    await settle()
    expect(textarea().attributes('readonly')).toBeUndefined()
  })

  it('resizes the editor by dragging and with the arrow keys', async () => {
    const { findField, settle } = await mountSchema({
      schema: {
        fields: { snippet: { type: 'code', resizable: true } }
      }
    })
    const field = findField('snippet') as DOMWrapper<HTMLElement>
    // happy-dom doesn't lay out, so the editor gets a height to start from:
    field.element.style.height = '100px'
    field.element.style.fontSize = '10px'
    const handle = field.find('.dito-resize')
    await dragResizeHandle(handle, 50, 80)
    await settle()
    expect(field.element.style.height).toBe('130px')
    await handle.trigger('keydown', { key: 'ArrowUp' })
    await settle()
    expect(field.element.style.height).toBe('120px')
  })

  it('highlights the code in the language of `language`', async () => {
    const { findField, data, settle } = await mountSchema({
      schema: {
        fields: {
          lang: { type: 'text' },
          snippet: {
            type: 'code',
            language: ({ item }: SchemaContext) => item.lang
          }
        }
      },
      data: { lang: 'javascript', snippet: 'a {}' }
    })
    const code = () => findField('snippet').find('code')
    expect(code().classes()).toContain('language-javascript')
    data.lang = 'css'
    await settle()
    expect(code().classes()).toContain('language-css')
    expect(code().classes()).not.toContain('language-javascript')
  })

  it('focuses the textarea of the editor', async () => {
    const focus = vi.fn()
    const blur = vi.fn()
    const { findField, focusField } = await mountSchema({
      schema: {
        fields: { snippet: { type: 'code', onFocus: focus, onBlur: blur } }
      }
    })
    const textarea = findField('snippet').find('textarea').element
    await focusField('snippet')
    expect(document.activeElement).toBe(textarea)
    expect(focus).toHaveBeenCalledOnce()
    textarea.blur()
    expect(blur).toHaveBeenCalledOnce()
  })
})
