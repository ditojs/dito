import { isHostname } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

export const hostname: Validator = {
  validate: value => isHostname(value),
  message: 'is not a host name'
}
