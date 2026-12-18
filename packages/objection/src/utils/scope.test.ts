import { getScope } from './scope.ts'

describe('getScope()', () => {
  it('detects graph scopes with a leading ^', () => {
    expect(getScope('^published')).toEqual({
      scope: 'published',
      graph: true
    })
  })

  it('returns plain scopes as they are', () => {
    expect(getScope('published')).toEqual({
      scope: 'published',
      graph: false
    })
  })

  it('handles nullish expressions', () => {
    // @ts-expect-error Nullish on purpose.
    expect(getScope(undefined)).toEqual({ scope: undefined, graph: false })
    // @ts-expect-error Nullish on purpose.
    expect(getScope(null)).toEqual({ scope: null, graph: false })
  })
})
