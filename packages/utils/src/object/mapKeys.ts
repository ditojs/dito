import type { Dictionary } from '../types.ts'

/**
 * Transforms object keys by applying a callback function to each
 * key-value pair. Returns a new object with the transformed keys and
 * original values.
 */
export function mapKeys<T extends Dictionary<any>, K extends keyof any>(
  object: T,
  callback: (key: keyof T, value: T[keyof T], object: T) => K
): Record<K, T[keyof T]>
export function mapKeys(
  object: Dictionary<unknown>,
  callback: (key: string, value: unknown, object: object) => PropertyKey
): Record<PropertyKey, unknown> {
  return Object.keys(object).reduce(
    (mapped: Record<PropertyKey, unknown>, key) => {
      const value = object[key]
      mapped[callback(key, value, object)] = value
      return mapped
    },
    {}
  )
}
