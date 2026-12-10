import { describe, expectTypeOf, it } from 'vitest'
import { deindent } from '@ditojs/utils'

describe('deindent', () => {
  it('works as a template tag', () => {
    expectTypeOf(deindent`
      a ${1}
    `).toBeString()
  })

  it('accepts strings and arrays of strings', () => {
    expectTypeOf(deindent('a')).toBeString()
    expectTypeOf(deindent(['a', 'b'], 1)).toBeString()
  })
})
