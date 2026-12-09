import {
  isArray,
  isObject,
  isString,
  isBoolean,
  isNumber,
  isFunction,
  isDate,
  isRegExp,
  asArray
} from '@ditojs/utils'

// The constructors of the types that schema values are checked against and
// converted to, e.g. `Boolean`, by their names:
export interface ValueType {
  readonly name: string
}

const typeCheckers: Record<string, (value: unknown) => boolean> = {
  Boolean: isBoolean,
  Number: isNumber,
  String: isString,
  Date: isDate,
  Array: isArray,
  Object: isObject,
  RegExp: isRegExp,
  Function: isFunction
}

// Declare these separately from the `typeConverters` object, to prevent
// Babel issues with `Object` overriding the global `Object`:
// Schema values of any type are converted:
const toBoolean = (value: any) => !!value
const toNumber = (value: any) => +value
const toString = (value: any) => String(value)

const toDate = (value: any) => (isDate(value) ? value : new Date(value))

const toArray = (value: any) =>
  isArray(value)
    ? value
    : isString(value)
      ? value.split(',')
      : asArray(value)

const toObject = (value: any) =>
  isObject(value)
    ? value
    : // Convert `true` to an empty object, for `creatable` & co:
      value === true
      ? {}
      : null

const toRegExp = (value: any) => (isRegExp(value) ? value : new RegExp(value))

const typeConverters: Record<string, (value: any) => unknown> = {
  Boolean: toBoolean,
  Number: toNumber,
  String: toString,
  Date: toDate,
  Array: toArray,
  Object: toObject,
  RegExp: toRegExp
}

export function isMatchingType(
  types: ValueType[] | null | undefined,
  value: unknown
): boolean {
  if (types && value != null) {
    for (const type of types) {
      if (typeCheckers[type.name]?.(value)) {
        return true
      }
    }
  }
  return false
}

export function convertType(
  type: ValueType | string | null | undefined,
  value: unknown
): unknown {
  const converter = type && typeConverters[isString(type) ? type : type.name]
  return converter ? converter(value) : value
}
