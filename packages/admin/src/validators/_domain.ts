import { isDomain } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

export const domain: Validator = {
  validate: value => isDomain(value),
  message: 'is not a domain'
}
