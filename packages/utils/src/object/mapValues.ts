import type { Dictionary } from '../types.ts'
import { asCallback } from './asCallback.ts'

/**
 * Maps the values of an object using a callback function, or extracts a
 * property when a string is provided.
 */
export function mapValues<
  T extends Dictionary<any>,
  K extends Extract<keyof T[keyof T], string>
>(
  object: T,
  callback: K
): Record<keyof T, T[keyof T][K]>
export function mapValues<T extends Dictionary<any>, K>(
  object: T,
  callback: (value: T[keyof T], key: keyof T, object: T) => K
): Record<keyof T, K>
export function mapValues(
  object: Dictionary<unknown>,
  callback: string | ((value: unknown, key: string, object: object) => unknown)
): Dictionary<unknown> {
  callback = asCallback(callback)
  return Object.keys(object).reduce((mapped: Dictionary<unknown>, key) => {
    mapped[key] = callback(object[key], key, object)
    return mapped
  }, {})
}
