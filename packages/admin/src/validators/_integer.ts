import { keywords } from '@ditojs/schema'
import type { Validator } from '../utils/schema/validation.ts'

// `integer: true` checks the type `integer` of the server:
export const integer: Validator = {
  validate: value => keywords.type.validate(value, 'integer'),
  // The schema's types don't tell that the message of `type` is a function:
  message: (keywords.type.message as (type: string) => string)('integer')
}
