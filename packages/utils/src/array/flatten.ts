import { isArray } from '../base/index.ts'
import type { RecursiveArray } from '../types.ts'

/**
 * Recursively flattens a nested array.
 *
 * @param array The array to recursively flatten.
 * @param [maxDepth] The maximum recursion depth.
 * @return Returns the new flattened array.
 */
export function flatten<T>(
  array: RecursiveArray<T>,
  maxDepth = Infinity
): T[] {
  const res: T[] = []
  const add = (array: RecursiveArray<T>, depth: number) => {
    for (let i = 0, l = array.length; i < l; i++) {
      const value = array[i]
      if (depth < maxDepth && isArray(value)) {
        add(value, depth + 1)
      } else {
        // Arrays beyond `maxDepth` stay as they are:
        res.push(value as T)
      }
    }
  }
  add(array, 0)
  return res
}
