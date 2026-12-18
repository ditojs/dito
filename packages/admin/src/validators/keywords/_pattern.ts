import { isString } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

export const pattern: Keyword<string, (pattern: string) => string> = {
  // Patterns are strings, compiled with `u` as Ajv does:
  validate: (value: string, pattern: string) => (
    !isString(value) || new RegExp(pattern, 'u').test(value)
  ),
  message: pattern => `must match pattern "${pattern}"`
}
