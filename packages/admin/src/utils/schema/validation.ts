import * as validators from '../../validators/index.ts'
import {
  isFunction,
  isString,
  isRegExp,
  asArray,
  normalizeDataPath,
  parseDataPath
} from '@ditojs/utils'

// The validations of a field by the names of their validators, with their
// settings, which differ by validator:
export type Validations = Record<string, any>

// The validators extend the keywords of `@ditojs/schema` with the field's other
// validations, and may fail with their own message:
export interface Validator<Setting = any> {
  // Values of any type reach the validators:
  validate(
    value: any,
    setting: Setting,
    validations: Validations
  ): boolean | string
  message?: string | ((setting: Setting, validations: Validations) => string)
  validatesEmptyValues?: boolean
}

export type DataPathMatch =
  | string
  | string[]
  | RegExp
  | ((dataPath: string) => boolean)

// The validators of the server's formats, `uri` with the scheme it requires:
export const validatorsByFormat: Record<string, string> = {
  'email': 'email',
  'hostname': 'hostname',
  'password': 'password',
  'uri': 'url',
  'iso-time': 'isoTime'
}

// Return errors in the format of server errors, `[{ message }]`:
export function getValueValidationErrors(
  value: unknown,
  validations: Validations
): { message: string }[] {
  const errors: { message: string }[] = []
  for (const [name, setting] of Object.entries(validations)) {
    const validator = getValidator(name)
    if (
      validator &&
      // Apply most validators only to values that aren't empty:
      (validator.validatesEmptyValues || value != null && value !== '')
    ) {
      const { validate, message } = validator
      const result = validate(value, setting, validations)
      // Validators fail with a falsy result, or with their own message:
      if (!result || isString(result)) {
        errors.push({
          message: isString(result)
            ? result
            : isFunction(message)
              ? message(setting, validations)
              : // Only `password` has no message, and it never fails:
                message!
        })
      }
    }
  }
  return errors
}

const warnedUnknownValidatorNames = new Set<string>()
const validatorsByName: Record<string, Validator | undefined> = validators

// Warn once per name about unknown validators:
function getValidator(name: string): Validator | null {
  const validator = validatorsByName[name] ?? null
  if (!validator && !warnedUnknownValidatorNames.has(name)) {
    warnedUnknownValidatorNames.add(name)
    console.warn(`Unknown validator '${name}' is ignored.`)
  }
  return validator
}

export function getMatchingValidationErrors<T>(
  errors: Record<string, T> | null,
  match: DataPathMatch
): Record<string, T> | null {
  const isMatchingDataPath = getDataPathMatcher(match)
  const matchingEntries = Object.entries(errors || {}).filter(
    ([dataPath]) => isMatchingDataPath(dataPath)
  )
  return matchingEntries.length > 0
    ? Object.fromEntries(matchingEntries)
    : null
}

// Match data paths with a function, a regular expression, or data paths with
// `*` for one level and `**` for zero or more levels, or for what's inside at
// the end, like `@ditojs/utils`:
export function getDataPathMatcher(
  match: DataPathMatch
): (dataPath: string) => boolean {
  if (isFunction(match)) {
    return match
  } else if (isRegExp(match)) {
    return (dataPath: string) => match.test(dataPath)
  } else {
    const patterns = asArray(match).map(
      pattern => parseDataPath(normalizeDataPath(pattern))
    )
    return (dataPath: string) => {
      const path = parseDataPath(dataPath)
      return patterns.some(pattern => isMatchingPath(pattern, path))
    }
  }
}

function isMatchingPath(pattern: string[], path: string[]): boolean {
  const [part, ...patternRest] = pattern
  const [token, ...pathRest] = path
  if (part === '**') {
    // Match zero levels with the rest, or consume one level and match more.
    // At the end, match what's inside only:
    return patternRest.length > 0
      ? isMatchingPath(patternRest, path) ||
        path.length > 0 && isMatchingPath(pattern, pathRest)
      : path.length > 0
  } else if (part === undefined || token === undefined) {
    return part === token
  } else {
    return (
      (part === '*' || part === token) &&
      isMatchingPath(patternRest, pathRest)
    )
  }
}
