import { isCreditCard } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

export const creditcard: Validator = {
  validate: value => isCreditCard(value),
  message: 'is invalid'
}
