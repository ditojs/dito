import { isArray } from '../base/index.ts'
import { asCallback } from './asCallback.ts'

/**
 * Groups items in a collection by a key returned from the callback function,
 * or by a property name when a string is provided.
 */
export function groupBy<T, K extends Extract<keyof T, string>>(
  collection: T[] | Record<string, T>,
  callback: K
): Record<string, T[]>
export function groupBy<T, K extends string | number | symbol>(
  collection: T[] | Record<string, T>,
  callback: (item: T) => K
): Record<K, T[]>
export function groupBy(
  collection: unknown[] | Record<string, unknown>,
  callback: string | ((item: unknown) => PropertyKey)
): Record<PropertyKey, unknown[]> {
  const array = isArray(collection)
    ? collection
    : Object.values(collection)
  callback = asCallback(callback)
  return array.reduce((groups: Record<PropertyKey, unknown[]>, item) => {
    const key = callback(item)
    const group = groups[key] || (groups[key] = [])
    group.push(item)
    return groups
  }, {})
}
