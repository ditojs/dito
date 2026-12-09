import { isAbsoluteUrl, isUrl } from '@ditojs/utils'
import type { Validator } from '../utils/schema/validation.ts'

export const url: Validator = {
  // Require a scheme, as the server's `uri` format does:
  validate: value => isAbsoluteUrl(value) && isUrl(value),
  message: 'is not a valid URL'
}
