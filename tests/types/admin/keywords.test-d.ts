import { describe, expectTypeOf, it } from 'vitest'
import type { keywords } from '../../../packages/admin/src/validators/definitions.ts'

describe('keywords', () => {
  const { type, _enum, decimals, minItems } = {} as typeof keywords

  it('describes settings in message functions', () => {
    expectTypeOf(type.message).toEqualTypeOf<
      (type: string | string[]) => string
    >()
    expectTypeOf(minItems.message).toEqualTypeOf<
      (minItems: number) => string
    >()
    expectTypeOf(decimals.message).toBeCallableWith('*')
  })

  it('has a string message for enum', () => {
    expectTypeOf(_enum.message).toBeString()
  })
})
