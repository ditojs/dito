import type { ArrayLike } from '../types.ts'

/**
 * Re-export of `Array.isArray` as a type guard.
 */
export const { isArray } = Array

/**
 * Determines whether both supplied values are the same value, using the
 * SameValue algorithm.
 * @see {@link http://ecma-international.org/ecma-262/5.1/#sec-9.12 The SameValue Algorithm}
 */
export const { is } = Object

const { toString } = Object.prototype

/**
 * Determines whether the supplied value is a plain object.
 */
export function isPlainObject(arg: any): arg is Record<string, unknown> {
  const ctor = arg?.constructor
  // We also need to check for ctor.name === 'Object', in case this is an object
  // from another global scope (e.g. another vm context in Node.js).
  // When an value has no constructor, it was created with `Object.create(null)`
  return !!(
    arg && (
      ctor && (ctor === Object || ctor.name === 'Object') ||
      !ctor && !isModule(arg)
    )
  )
}

/**
 * Determines whether the supplied value is a plain `Array` instance.
 */
export function isPlainArray(arg: any): arg is any[] {
  const ctor = arg?.constructor
  // See `isPlainObject()` for explanation.
  return !!(arg && ctor && (ctor === Array || ctor.name === 'Array'))
}

/**
 * Determines whether the supplied value is an object.
 */
export function isObject(arg: any): arg is Record<string, unknown> {
  return !!arg && typeof arg === 'object' && !isArray(arg)
}

/**
 * Determines whether the supplied value is a function.
 */
export function isFunction(arg: any): arg is (...args: any[]) => any {
  return !!arg && typeof arg === 'function'
}

function getPrimitiveCheck<T>(name: string): (arg: any) => arg is T {
  // Create checking function for all primitive types (number, string, boolean)
  // that also matches their Object wrappers. We can't check `valueOf()` returns
  // here because `new Date().valueOf()` also returns a number.
  const typeName = name.toLowerCase()
  const toStringName = `[object ${name}]`
  return function (arg: any): arg is T {
    const type = typeof arg
    return (
      type === typeName ||
      !!arg && type === 'object' && toString.call(arg) === toStringName
    )
  }
}

/**
 * Determines whether the supplied value is an ES module object.
 */
export const isModule: (arg: any) => boolean = getPrimitiveCheck('Module')

/**
 * Determines whether the supplied value is a number.
 */
export const isNumber = getPrimitiveCheck<number>('Number')

/**
 * Determines whether the supplied value is a string.
 */
export const isString = getPrimitiveCheck<string | String>('String')

/**
 * Determines whether the supplied value is a boolean.
 */
export const isBoolean = getPrimitiveCheck<boolean>('Boolean')

/**
 * Determines whether the supplied value is an integer.
 */
// `Number.isInteger()` is no type guard in TypeScript's lib:
export function isInteger(arg: any): arg is number {
  return Number.isInteger(arg)
}

/**
 * Determines whether the supplied value is a Date object.
 */
export function isDate(arg: any): arg is Date {
  return !!arg && toString.call(arg) === '[object Date]'
}

/**
 * Determines whether the supplied value is a regular expression (RegExp).
 */
export function isRegExp(arg: any): arg is RegExp {
  return !!arg && toString.call(arg) === '[object RegExp]'
}

/**
 * Determines whether the supplied value is a typed array, e.g. a Uint8Array or
 * a Node.js Buffer.
 */
export function isTypedArray(arg: any): arg is ArrayBufferView {
  return ArrayBuffer.isView(arg) && toString.call(arg) !== '[object DataView]'
}

/**
 * Determines whether the supplied value is a Promise.
 */
export function isPromise(arg: any): arg is Promise<any> {
  return !!arg && isFunction(arg.then) && isFunction(arg.catch)
}

/**
 * Determines whether the supplied value is an async function.
 */
export function isAsync(arg: any): arg is (...args: any[]) => Promise<any> {
  return arg?.[Symbol.toStringTag] === 'AsyncFunction'
}

/**
 * Determines whether the supplied value is array like, i.e. it has a length
 * property between `0` and `Number.MAX_SAFE_INTEGER` and is not a function.
 */
export function isArrayLike(arg: any): arg is ArrayLike<any> {
  const length = arg?.length
  return (
    length != null &&
    !isFunction(arg) &&
    isNumber(length) &&
    length >= 0 &&
    length <= Number.MAX_SAFE_INTEGER
  )
}

/**
 * Determines whether the supplied value can be considered empty,
 * i.e. undefined, null, an empty string or array, an empty `Map` or `Set`,
 * or an object without properties, except dates.
 */
export function isEmpty(arg: any): boolean {
  return arg instanceof Map || arg instanceof Set
    ? arg.size === 0
    : arg == null ||
      isArrayLike(arg) && arg.length === 0 ||
      isObject(arg) && !isDate(arg) && Object.keys(arg).length === 0
}

/**
 * Returns the supplied value as an object. The most frequent use case is to
 * add properties to a primitive. As primitives are immutable, they need to be
 * converted to an object in order to do so.
 *
 * @see {@link https://2ality.com/2011/04/javascript-converting-any-value-to.html JavaScript: converting any value to an object}
 */
export function asObject<T>(
  arg: T
): T extends null | undefined ? T : T & Object
export function asObject(arg: unknown): unknown {
  return arg != null ? Object(arg) : arg
}

/**
 * Returns the supplied value as an array.
 *
 * When the supplied value is an array, the original array is returned. When
 * the supplied value is undefined, an empty array is returned. Otherwise an
 * array is returned containing the supplied value as its only element.
 */
export function asArray<T>(
  arg: T
): T extends readonly any[] ? T : Exclude<T, undefined>[]
export function asArray(arg: unknown): unknown[] {
  return isArray(arg) ? arg : arg !== undefined ? [arg] : []
}

/**
 * Returns the supplied value as a function.
 *
 * When the supplied value is a function, the original function is returned.
 * Otherwise a function is returned that returns the value when called.
 */
export function asFunction<T>(arg: T): T extends Function ? T : () => T
export function asFunction(arg: unknown): Function {
  return isFunction(arg) ? arg : () => arg
}
