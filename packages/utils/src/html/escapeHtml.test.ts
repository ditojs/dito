import { escapeHtml } from './escapeHtml.ts'

describe('escapeHtml()', () => {
  it('should escape quotes, ampersands, and smaller/greater than signs', () => {
    expect(escapeHtml('<div id="me, myself & i"/>'))
      .toBe('&lt;div id=&quot;me, myself &amp; i&quot;/&gt;')
  })

  it('should escape single quotes', () => {
    expect(escapeHtml(`<div title='it's me'/>`))
      .toBe('&lt;div title=&#39;it&#39;s me&#39;/&gt;')
  })

  it('should return an empty string if nothing can be processed', () => {
    // @ts-expect-error: Missing value.
    expect(escapeHtml()).toBe('')
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml('')).toBe('')
  })

  it('should handle falsy values correctly', () => {
    // @ts-expect-error: Not a string, but supported.
    expect(escapeHtml(0)).toBe('0')
    // @ts-expect-error: Not a string, but supported.
    expect(escapeHtml(false)).toBe('false')
  })
})
