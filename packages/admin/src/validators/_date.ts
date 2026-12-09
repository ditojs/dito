import { isDate } from '@ditojs/utils'
import { convertToDate } from '../utils/date.ts'
import type { Validator } from '../utils/schema/validation.ts'

// Dates are edited as `Date` objects, but code can write invalid ones, or
// strings that aren't dates:
export const date: Validator = {
  validate: value => {
    const date = convertToDate(value)
    return isDate(date) && !isNaN(date.getTime())
  },
  message: 'must be a valid date'
}
