import type { Dictionary } from '../types.ts'
import { asCallback } from './asCallback.ts'

/**
 * Creates an object composed of the object properties predicate returns
 * truthy for. When a string is provided, filters by the truthiness of that
 * property on each value.
 * @param object The source object.
 * @param callback Callback invoked with three arguments: (value, key, item),
 * or a property name string to check for truthiness.
 */
export function pickBy<
  T extends Dictionary<any>,
  K extends Extract<keyof T[keyof T], string>
>(
  object: T,
  callback: K
): Partial<T>
export function pickBy<T extends Dictionary<any>>(
  object: T,
  callback: (value: T[keyof T], key: keyof T, object: T) => any
): Partial<T>
export function pickBy(
  object: Dictionary<unknown>,
  callback: string | ((value: unknown, key: string, object: object) => unknown)
): Dictionary<unknown> {
  callback = asCallback(callback)
  return Object.entries(object).reduce(
    (result: Dictionary<unknown>, [key, value]) => {
      if (callback(value, key, object)) {
        result[key] = value
      }
      return result
    },
    {}
  )
}
