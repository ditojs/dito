import path from 'path'
import { resolveFileUrl } from './asset.ts'

describe('resolveFileUrl()', () => {
  it('resolves relative file urls to absolute ones', () => {
    expect(resolveFileUrl('file://covers/front.png')).toBe(
      `file://${path.resolve('covers/front.png')}`
    )
  })

  it('normalizes absolute file urls', () => {
    expect(resolveFileUrl('file:///covers/../front.png')).toBe(
      'file:///front.png'
    )
  })

  it('leaves other urls and nullish values untouched', () => {
    expect(resolveFileUrl('https://example.com/a.png')).toBe(
      'https://example.com/a.png'
    )
    // @ts-expect-error Nullish on purpose.
    expect(resolveFileUrl(null)).toBe(null)
    // @ts-expect-error Nullish on purpose.
    expect(resolveFileUrl(undefined)).toBe(undefined)
  })
})
