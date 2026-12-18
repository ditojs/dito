import { isString } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const maxLength: Keyword<number, (maxLength: number) => string> = {
  // Count code points as Ajv does, not UTF-16 units:
  validate: (value, maxLength) => (
    !isString(value) || [...value].length <= maxLength
  ),
  message: maxLength =>
    maxLength === 1
      ? 'must be at most one character long'
      : `must be at most ${maxLength} characters long`
}
