import { isNumber } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const maximum: Keyword<number, (maximum: number) => string> = {
  validate: (value, maximum) => !isNumber(value) || value <= maximum,
  message: maximum => `must be ${maximum} or less`
}
