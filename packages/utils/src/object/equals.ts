import { is, isArray, isObject, isTypedArray } from '../base/index.ts'

const { toString } = Object.prototype

/**
 * Determines whether the supplied values can be considered equal through
 * recursive comparison of object properties and array elements, including
 * typed arrays. Non-objects and non-arrays are compared using the SameValue
 * algorithm. Objects and typed arrays are only equal to values with the same
 * constructor or the same `Object.prototype.toString()` tag, so instances of
 * different classes with the same properties are equal, and so are a `Buffer`
 * and a `Uint8Array` with the same bytes.
 */
export function equals(arg1: any, arg2: any): boolean {
  if (arg1 === arg2) {
    return true
  }
  if (arg1 != null && arg2 != null) {
    // Objects without prototype have no `valueOf()` to unwrap them with:
    arg1 = arg1.valueOf ? arg1.valueOf() : arg1
    arg2 = arg2.valueOf ? arg2.valueOf() : arg2
    if (is(arg1, arg2)) {
      return true
    }
    if (
      isArray(arg1) && isArray(arg2) ||
      isTypedArray(arg1) && isSameType(arg1, arg2)
    ) {
      // Typed arrays are array-like too:
      const list1 = arg1 as ArrayLike<unknown>
      let { length } = list1
      if (length === arg2.length) {
        while (length--) {
          if (!equals(list1[length], arg2[length])) {
            return false
          }
        }
        return true
      }
    } else if (isObject(arg1) && isObject(arg2) && isSameType(arg1, arg2)) {
      const keys = Object.keys(arg1)
      if (keys.length === Object.keys(arg2).length) {
        for (const key of keys) {
          if (!(Object.hasOwn(arg2, key) && equals(arg1[key], arg2[key]))) {
            return false
          }
        }
        return true
      }
    }
  }
  return false
}

function isSameType(arg1: object, arg2: object) {
  return (
    arg1.constructor === arg2.constructor ||
    toString.call(arg1) === toString.call(arg2)
  )
}
