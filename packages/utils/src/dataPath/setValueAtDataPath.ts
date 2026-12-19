import { parseDataPath } from './parseDataPath.ts'
import { getValueAtDataPath } from './getValueAtDataPath.ts'
import type { OrArrayOf } from '../types.ts'

/**
 * Sets a value in a nested object or array at a given path. Parses the
 * path, navigates to the parent location, and assigns the value.
 * Mutates the original object.
 *
 * @param obj The object or array to set the value on.
 * @param path The data path to the target location.
 * @param value The value to set.
 * @returns The modified object.
 * @see {@link parseDataPath} for supported path formats.
 */
export function setValueAtDataPath<O>(
  obj: O,
  path: OrArrayOf<string>,
  value: any
): O {
  const parts = parseDataPath(path)
  if (parts.length === 0 || parts.includes('__proto__')) {
    throw new Error(`Invalid data path: '${path}'.`)
  }
  const last = parts.pop()!
  const dest = getValueAtDataPath(obj, parts, () => null)
  if (!(dest && typeof dest === 'object')) {
    throw new Error(`Invalid path: ${[...parts, last].join('/')}`)
  }
  dest[last] = value
  return obj
}
