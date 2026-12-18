import { isNumber } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const range: Keyword<
  [number, number],
  (range: [number, number]) => string
> = {
  validate: (value, [minimum, maximum]) => (
    !isNumber(value) || value >= minimum && value <= maximum
  ),
  message: ([minimum, maximum]) => `must be between ${minimum} and ${maximum}`
}
