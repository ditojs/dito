import { isArray } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const maxItems: Keyword<number, (maxItems: number) => string> = {
  validate: (value, maxItems) => !isArray(value) || value.length <= maxItems,
  message: maxItems =>
    maxItems === 1
      ? 'must contain at most one item'
      : `must contain at most ${maxItems} items`
}
