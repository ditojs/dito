import { describe, expectTypeOf, it } from 'vitest'
import {
  escapeHtml,
  html,
  isHtml,
  stripHtml,
  type Html
} from '@ditojs/utils'

describe('html', () => {
  it('returns Html from tagged templates and arrays of strings', () => {
    expectTypeOf(html`<b>${'Tom & Jerry'}</b>`).toEqualTypeOf<Html>()
    expectTypeOf(html(['<b>bold</b>'])).toEqualTypeOf<Html>()
    expectTypeOf(html`<b>bold</b>`.value).toBeString()
  })

  it('narrows values with isHtml()', () => {
    const value = {} as string | Html
    if (isHtml(value)) {
      expectTypeOf(value).toEqualTypeOf<Html>()
    }
  })
})

describe('escapeHtml', () => {
  it('accepts strings, numbers and booleans', () => {
    expectTypeOf(escapeHtml).toBeCallableWith('<b>')
    expectTypeOf(escapeHtml).toBeCallableWith(0)
    expectTypeOf(escapeHtml).toBeCallableWith(false)
    expectTypeOf(escapeHtml).toBeCallableWith(null)
  })
})

describe('stripHtml', () => {
  it('accepts strings, numbers and booleans', () => {
    expectTypeOf(stripHtml).toBeCallableWith('<b>')
    expectTypeOf(stripHtml).toBeCallableWith(0)
    expectTypeOf(stripHtml).toBeCallableWith(false)
    expectTypeOf(stripHtml).toBeCallableWith(null)
  })
})
