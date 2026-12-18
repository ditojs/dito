import { isArray } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const minItems: Keyword<number, (minItems: number) => string> = {
  validate: (value, minItems) => !isArray(value) || value.length >= minItems,
  message: minItems =>
    minItems === 1
      ? 'must contain at least one item'
      : `must contain at least ${minItems} items`
}
