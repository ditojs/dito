import { capitalize } from './capitalize.ts'

describe('capitalize()', () => {
  it('should capitalize hyphenated text', () => {
    expect(capitalize('some-hyphenated-text')).toBe('Some-Hyphenated-Text')
  })

  it('should capitalize underscored text', () => {
    expect(capitalize('some_underscored_text')).toBe('Some_Underscored_Text')
  })

  it('should capitalize a camel-cased text', () => {
    expect(capitalize('someCamelCasedText')).toBe('SomeCamelCasedText')
  })

  it('should capitalize normal text', () => {
    expect(capitalize('some normal text')).toBe('Some Normal Text')
  })

  it('should not consider numbers as word-breaks', () => {
    expect(capitalize('one234five')).toBe('One234five')
    expect(capitalize('the 1st place')).toBe('The 1st Place')
  })

  it('should support umlauts', () => {
    expect(capitalize('mäuse häuschen')).toBe('Mäuse Häuschen')
  })

  it('should return an empty string if nothing can be processed', () => {
    // @ts-expect-error: Missing value.
    expect(capitalize()).toBe('')
    // @ts-expect-error: Not a string.
    expect(capitalize(null)).toBe('')
    expect(capitalize('')).toBe('')
  })
})
