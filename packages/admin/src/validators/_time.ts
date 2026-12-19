import { isDate, isString } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

// The `time` format of the server, without a zone, also as `Date` objects that
// `DitoTimeField` edits:
export const time: Validator = {
  validate: value =>
    isDate(value)
      ? !isNaN(value.getTime())
      : isString(value) && timePattern.test(`${value}`),
  message: 'must be a valid time'
}

const timePattern = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?$/
