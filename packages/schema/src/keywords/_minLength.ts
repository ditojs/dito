import { isString } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const minLength: Keyword<number, (minLength: number) => string> = {
  // Unlike other keywords, the admin applies `minLength` to `''` too:
  validatesEmptyValues: true,
  // Count code points as Ajv does, not UTF-16 units:
  validate: (value, minLength) => (
    !isString(value) || [...value].length >= minLength
  ),
  message: minLength =>
    minLength === 1
      ? 'must not be empty'
      : `must be at least ${minLength} characters long`
}
