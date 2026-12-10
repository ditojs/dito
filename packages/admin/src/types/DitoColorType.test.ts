import { vi } from 'vitest'
import { hyphenate } from '@ditojs/utils'
import { setupView } from '../utils/schema/setup.ts'
import { mountSchema, mountForm, enterValue } from '../test/mount.ts'
import type { SchemaContext } from '../../types/index.d.ts'
import type { Api } from '../utils/types.ts'

describe('DitoColorType', () => {
  beforeEach(() => {
    // The color picker's popup waits for its layout, which happy-dom lacks.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
  })

  it('displays the color as hex digits with a preview', async () => {
    const { findField } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: '#FF8000' }
    })
    const field = findField('background')
    expect(field.find('input').element.value).toBe('ff8000')
    expect(
      field.find('.dito-color__preview div').attributes('style')
    ).toMatch(/background: #ff8000/)
  })

  it('displays colors with alpha as eight hex digits', async () => {
    const { findField } = await mountSchema({
      schema: { fields: { overlay: { type: 'color', alpha: true } } },
      data: { overlay: 'rgba(0, 0, 255, 0.5)' }
    })
    expect(findField('overlay').find('input').element.value).toBe('0000ff80')
  })

  it('writes entered colors once the input is blurred', async () => {
    const { findField, data } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: '#ff8000' }
    })
    const input = findField('background').find('input')
    await input.trigger('focus')
    await enterValue(input, '00ff00')
    // Typed colors aren't written while typing, as they may be incomplete:
    expect(data.background).toBe('#ff8000')
    await input.trigger('blur')
    await vi.waitFor(() => expect(data.background).toBe('#00ff00'))
  })

  it('validates entered colors on blur', async () => {
    const { findField, getErrors, settle } = await mountSchema({
      schema: {
        fields: {
          background: {
            type: 'color',
            validate: ({ value }: SchemaContext) => value !== '#000000'
          }
        }
      },
      data: { background: '#ff8000' }
    })
    const input = findField('background').find('input')
    await input.trigger('focus')
    await enterValue(input, '000000')
    await input.trigger('blur')
    await settle()
    expect(getErrors('background')).toEqual([
      'The background field is invalid.'
    ])
  })

  it('ignores invalid colors', async () => {
    const { findField, data } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: '#ff8000' }
    })
    await enterValue(findField('background').find('input'), 'nope')
    expect(data.background).toBe('#ff8000')
  })

  it('converts colors to the format of `colorFormat`', async () => {
    const { findField, data } = await mountSchema({
      schema: {
        fields: {
          rgb: { type: 'color', colorFormat: 'rgb' },
          hex8: { type: 'color', colorFormat: 'hex8' }
        }
      }
    })
    await enterValue(findField('rgb').find('input'), 'ff0000')
    await enterValue(findField('hex8').find('input'), 'ff0000')
    expect(data.rgb).toEqual({ r: 255, g: 0, b: 0, a: 1 })
    expect(data.hex8).toBe('#ff0000ff')
  })

  it('rejects the color format `name`', async () => {
    const schema = {
      type: 'view',
      fields: { background: { type: 'color', colorFormat: 'name' } }
    }
    await expect(
      setupView(
        { defaults: {}, normalizePath: hyphenate } as Api,
        schema,
        'colors'
      )
    ).rejects.toThrow(`Unsupported color format: 'name'.`)
  })

  it('emits change once entered colors are written on blur', async () => {
    const onChange = vi.fn()
    const { findField, getComponent, data } = await mountForm({
      schema: {
        fields: { background: { type: 'color', onChange } }
      },
      data: { background: '#ff8000' }
    })
    const input = findField('background').find('input')
    await input.trigger('focus')
    await enterValue(input, '00ff00')
    expect(onChange).not.toHaveBeenCalled()
    await input.trigger('blur')
    await vi.waitFor(() => expect(data.background).toBe('#00ff00'))
    // The focused input opened the picker, which still counts as editing:
    expect(onChange).not.toHaveBeenCalled()
    getComponent('background')!.showPopup = false
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
    expect(onChange.mock.calls[0][0].value).toBe('#00ff00')
  })

  it('emits change for colors picked once the picker closes', async () => {
    const onChange = vi.fn()
    const { getComponent, data, settle } = await mountForm({
      schema: {
        fields: { background: { type: 'color', onChange } }
      },
      data: { background: '#ff8000' }
    })
    const color = getComponent('background')!
    color.showPopup = true
    await settle()
    color.setPickerColor('#0000ff')
    color.setPickerColor('#00ff00')
    await settle()
    expect(data.background).toBe('#00ff00')
    expect(onChange).not.toHaveBeenCalled()
    color.showPopup = false
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
  })

  it('keeps the hue of picked grays until the value changes', async () => {
    const { getComponent, data, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: '#ff8000' }
    })
    const color = getComponent('background')!
    const gray = { space: 'hsb', h: 200, s: 0, b: 50, alpha: 1 }
    color.setPickerColor(gray)
    await settle()
    expect(data.background).toBe('#808080')
    expect(color.pickerColor).toEqual(gray)
    data.background = '#ffffff'
    await settle()
    expect(color.pickerColor).toMatchObject({ h: 0, s: 0, b: 100 })
  })

  it('clears the value with the clear button of clearable fields', async () => {
    const onChange = vi.fn()
    const { findField, data } = await mountSchema({
      schema: {
        fields: {
          background: { type: 'color', clearable: true, onChange }
        }
      },
      data: { background: '#ff8000' }
    })
    await findField('background').find('button[title="Clear"]').trigger('click')
    expect(data.background).toBe(null)
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce())
  })

  it('emits one change when cleared after picking a color', async () => {
    const onChange = vi.fn()
    const { getComponent, data, settle } = await mountForm({
      schema: {
        fields: { background: { type: 'color', onChange } }
      },
      data: { background: '#ff8000' }
    })
    const color = getComponent('background')!
    color.showPopup = true
    await settle()
    color.setPickerColor('#0000ff')
    color.clear()
    color.showPopup = false
    await settle()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(data.background).toBe(null)
    expect(onChange).toHaveBeenCalledOnce()
  })

  it(`doesn't write entered colors once cleared`, async () => {
    const { findField, getComponent, data, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: '#ff8000' }
    })
    const input = findField('background').find('input')
    await input.trigger('focus')
    await enterValue(input, '00ff00')
    getComponent('background')!.clear()
    await input.trigger('blur')
    await settle()
    expect(data.background).toBe(null)
  })

  it(`doesn't emit change for colors changed by code`, async () => {
    const onChange = vi.fn()
    const { data, settle } = await mountForm({
      schema: {
        fields: { background: { type: 'color', onChange } }
      },
      data: { background: '#ff8000' }
    })
    data.background = '#000000'
    await settle()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('converts colors to the remaining color formats', async () => {
    const formats = ['prgb', 'hsl', 'hsv', 'hex3', 'hex4', 'hex6']
    const { findField, data } = await mountSchema({
      schema: {
        fields: Object.fromEntries(
          formats.map(format => [
            format,
            { type: 'color', colorFormat: format }
          ])
        )
      }
    })
    for (const format of formats) {
      await enterValue(findField(format).find('input'), 'ff0000')
    }
    expect(data).toMatchObject({
      prgb: { r: '100%', g: '0%', b: '0%', a: 1 },
      hsl: { h: 0, s: 1, l: 0.5, a: 1 },
      hsv: { h: 0, s: 1, v: 1, a: 1 },
      hex3: '#f00',
      hex4: '#f00f',
      hex6: '#ff0000'
    })
  })

  it('keeps the alpha channel of hex colors with transparency', async () => {
    const { findField, data } = await mountSchema({
      schema: { fields: { overlay: { type: 'color', alpha: true } } }
    })
    await enterValue(findField('overlay').find('input'), '0000ff80')
    expect(data.overlay).toBe('#0000ff80')
  })

  it('opens the picker with the swatch button, at black without a value', async () => {
    const { findField, getComponent, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } }
    })
    const field = findField('background')
    const swatch = field.find('button[aria-label="Choose color"]')
    expect(swatch.find('div').attributes('style')).toMatch(
      /background: (#00000000|rgba\(0, 0, 0, 0\))/
    )
    await swatch.trigger('click')
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(true)
    expect(getComponent('background')!.pickerColor).toEqual({
      space: 'hsb',
      h: 0,
      s: 0,
      b: 0,
      alpha: 1
    })
  })

  it('opens the picker when the input is focused or clicked', async () => {
    const { findField, getComponent, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } }
    })
    const field = findField('background')
    await field.find('input').trigger('focus')
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(true)
    getComponent('background')!.showPopup = false
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(false)
    await field.find('input').trigger('click')
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(true)
  })

  it('keeps the focus in the input when the picker closes on Escape', async () => {
    const { findField, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } }
    })
    const field = findField('background')
    const input = field.find('input')
    input.element.focus()
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(true)
    await input.trigger('keydown', { key: 'Escape' })
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(false)
    expect(document.activeElement).toBe(input.element)
  })

  it(`doesn't open the picker of readonly fields`, async () => {
    const { findField, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color', readonly: true } } }
    })
    const field = findField('background')
    await field.find('input').trigger('focus')
    await settle()
    expect(field.find('.dito-color__popup').exists()).toBe(false)
  })

  it('keeps the value when picking the same color', async () => {
    const { getComponent, data, dataModel, settle } = await mountSchema({
      schema: { fields: { background: { type: 'color' } } },
      data: { background: 'red' }
    })
    const color = getComponent('background')!
    color.setPickerColor('#ff0000')
    await settle()
    expect(data.background).toBe('red')
    expect(dataModel.isDirty).toBe(false)
    color.setPickerColor('#ff000080')
    await settle()
    expect(data.background).toBe('#ff000080')
  })
})
