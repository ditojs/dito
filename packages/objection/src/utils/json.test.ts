import { formatJson } from './json.ts'

describe('formatJson()', () => {
  it('indents with two spaces by default', () => {
    expect(formatJson({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}')
  })

  it('formats without whitespace when not indented', () => {
    expect(formatJson({ a: [1] }, false)).toBe('{"a":[1]}')
  })
})
