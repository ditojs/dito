import { isEmail } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

export const email: Validator = {
  validate: value => isEmail(value),
  message: 'must be a valid email'
}
