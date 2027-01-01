import { stripHtml } from './stripHtml.ts'

describe('stripHtml()', () => {
  it('should remove html tags from strings', () => {
    expect(stripHtml('<p><b>this</b> is a marked-up string</p>'))
      .toBe('this is a marked-up string')
  })

  it('should return an empty string if nothing can be processed', () => {
    expect(stripHtml(undefined)).toBe('')
    expect(stripHtml(null)).toBe('')
    expect(stripHtml('')).toBe('')
  })

  it('should convert <br> tags to line-breaks', () => {
    expect(stripHtml('hello<br>world')).toBe('hello\nworld')
    expect(stripHtml('hello<br/>world')).toBe('hello\nworld')
    expect(stripHtml('hello<br />world')).toBe('hello\nworld')
  })

  it('should convert <p> tags to line-breaks', () => {
    expect(stripHtml('<p>First paragraph</p><p>Second paragraph</p>'))
      .toBe('First paragraph\nSecond paragraph')
    expect(stripHtml('<p>Only paragraph</p>'))
      .toBe('Only paragraph')
  })

  it('should trim leading and trailing whitespace', () => {
    expect(stripHtml('  <p>text</p>  ')).toBe('text')
    expect(stripHtml('<p>  text  </p>')).toBe('text')
  })

  it('should keep unclosed < characters and strip nested tags', () => {
    expect(stripHtml('a < b')).toBe('a < b')
    expect(stripHtml('<p>1 < 2</p>')).toBe('1 < 2')
    expect(stripHtml('<scr<b>ipt>alert(1)')).toBe('ipt>alert(1)')
    expect(stripHtml('<a title="a<b">x</a>')).toBe('x')
  })

  it('should handle many unclosed < characters in linear time', () => {
    for (const input of ['<br'.repeat(30000), `>${'<'.repeat(100000)}`]) {
      const start = performance.now()
      expect(stripHtml(input)).toBe(input)
      expect(performance.now() - start).toBeLessThan(250)
    }
  })
})
