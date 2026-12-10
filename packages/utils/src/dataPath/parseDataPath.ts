import { isArray, isString } from '../base/index.ts'
import type { OrArrayOf } from '../types.ts'

/**
 * Parses a data path string or array into an array of path segments.
 * Supports property access notation (`obj.arr[0].prop`), JSON pointers
 * (`/obj/arr/0/prop`), and relative paths. Always returns a new array
 * to prevent mutation. Returns `undefined` for `null` and `undefined`.
 */
export function parseDataPath(path: OrArrayOf<string>): string[]
export function parseDataPath(
  path: OrArrayOf<string> | null | undefined
): string[] | undefined
export function parseDataPath(
  path: OrArrayOf<string> | null | undefined
): string[] | undefined {
  if (isArray(path)) {
    return [...path] // Alway return new arrays (clones).
  } else if (isString(path)) {
    if (!path) return []
    const str = path
      // Convert from JavaScript property access notation to JSON pointers,
      // while preserving '..' in paths:
      .replace(/\.([^./]+)/g, '/$1')
      // Expand array property access notation ([])
      .replace(/\[['"]?([^'"\]]*)['"]?\]/g, '/$1')
    return /^\//.test(str) ? str.slice(1).split('/') : str.split('/')
  } else if (path != null) {
    throw new Error(`Invalid data path: '${path}'.`)
  }
}
