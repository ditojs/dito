import { keywords } from './definitions.ts'
import type { Validator } from '../utils/schema/validation.ts'

// `integer: true` checks the type `integer` of the server:
export const integer: Validator = {
  validate: value => keywords.type.validate(value, 'integer'),
  message: keywords.type.message('integer')
}
