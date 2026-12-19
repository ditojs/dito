import { isRegExp, isString } from '@ditojs/utils'
import type { Keyword } from '../types.ts'

type Pattern = string | RegExp

export const pattern: Keyword<Pattern, (pattern: Pattern) => string> = {
  // Strings are compiled with `u` as the server does, regular expressions keep
  // their flags, except `g` and `y`, with which `test()` starts where the last
  // match ended:
  validate: (value: string, pattern: Pattern) => {
    if (isRegExp(pattern) && /[gy]/.test(pattern.flags)) {
      throw new Error(`Invalid pattern: '${pattern}'.`)
    }
    return (
      !isString(value) ||
      (isRegExp(pattern) ? pattern : new RegExp(pattern, 'u')).test(value)
    )
  },
  message: pattern => `must match pattern "${pattern}"`
}
