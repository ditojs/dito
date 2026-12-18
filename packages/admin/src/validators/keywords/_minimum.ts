import { isNumber } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const minimum: Keyword<number, (minimum: number) => string> = {
  validate: (value, minimum) => !isNumber(value) || value >= minimum,
  message: minimum => `must be ${minimum} or more`
}
