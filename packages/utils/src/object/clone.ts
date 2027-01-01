import {
  isArray,
  isObject,
  isDate,
  isRegExp,
  isTypedArray,
  isFunction,
  isPromise
} from '../base/index.ts'
import { pick } from './pick.ts'

/**
 * Clones the supplied value.
 */
export function clone<T>(value: T, options?: {
  /**
   * Whether to clone the value shallowly.
   *
   * @defaultValue `false`
   */
  shallow?: boolean
  /**
   * Whether to clone all object properties, or only those that are defined
   * directly on that object, and are not inherited from the object's prototype.
   *
   * @defaultValue `true`
   */
  enumerable?: boolean
  /**
   * @defaultValue `true` if `options.enumerable` is true, `false` otherwise
   */
  descriptors?: boolean
  transferables?: any[]
  /**
   * Optional callback to process the cloned value.
   */
  processValue?: (value: T) => T | undefined | void
}): T {
  const {
    shallow = false,
    enumerable = true,
    descriptors = !enumerable,
    transferables = null,
    processValue = null
  } = options ?? {}

  const clones = new Map()

  const storeClone = (value: any, copy: any) => {
    clones.set(value, copy)
    return copy
  }

  const handleValue = (value: any): any =>
    shallow || transferables?.includes(value)
      ? value
      : clones.has(value)
        ? clones.get(value)
        : cloneValue(value)

  const cloneValue = (value: any) => {
    let copy = value
    if (isDate(value)) {
      const DateClass = value.constructor as DateConstructor
      copy = storeClone(value, new DateClass(+value))
    } else if (isRegExp(value)) {
      const RegExpClass = value.constructor as RegExpConstructor
      copy = storeClone(value, new RegExpClass(value))
    } else if (isArray(value)) {
      const ArrayClass = value.constructor as ArrayConstructor
      copy = storeClone(value, new ArrayClass(value.length))
      for (let i = 0, l = value.length; i < l; i++) {
        copy[i] = handleValue(value[i])
      }
    } else if (isTypedArray(value)) {
      // Use the `slice()` of all typed arrays, which keeps their class, e.g.
      // `Buffer`, since `Buffer#slice()` doesn't copy:
      copy = storeClone(value, Uint8Array.prototype.slice.call(value))
    } else if (isObject(value)) {
      // Rely on arg.clone() if it exists and assume it creates an actual clone.
      if (isFunction(value.clone)) {
        copy = storeClone(value, value.clone(options))
      } else if (isPromise(value)) {
        // https://stackoverflow.com/questions/37063293/can-i-clone-a-promise
        copy = storeClone(value, value.then())
      } else {
        // Prevent calling the actual constructor since it is not guaranteed to
        // work as intended here, and only clone non-inherited own properties.
        copy = storeClone(value, Object.create(Object.getPrototypeOf(value)))
        const keys = enumerable ? Object.keys(value) : Reflect.ownKeys(value)
        for (const key of keys) {
          if (descriptors) {
            const desc = Reflect.getOwnPropertyDescriptor(value, key)!
            if (desc.value != null) {
              desc.value = handleValue(desc.value)
            }
            Reflect.defineProperty(copy, key, desc)
          } else if (key === '__proto__') {
            Object.defineProperty(copy, key, {
              value: handleValue(value[key]),
              enumerable: true,
              configurable: true,
              writable: true
            })
          } else {
            copy[key] = handleValue(value[key as string])
          }
        }
      }
    }
    return pick(processValue?.(copy), copy)
  }

  return cloneValue(value)
}
