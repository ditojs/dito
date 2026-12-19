import { isArray } from '../base/index.ts'
import { parseDataPath } from './parseDataPath.ts'
import { getDeepWildcardEntries } from './getDeepWildcardEntries.ts'
import type { OrArrayOf } from '../types.ts'

/**
 * Retrieves a value from a nested object or array at a given path.
 * Supports property access notation (`obj.arr[0].prop`), JSON pointers
 * (`/obj/arr/0/prop`), and wildcard matching (`*` for one level, `**`
 * for zero or more levels, or for everything inside at the end of the path,
 * like in `.gitignore`).
 *
 * @param obj The object or array to retrieve from.
 * @param path The data path (multiple formats supported).
 * @param handleError Optional error handler called when the path is
 * invalid, with `(obj, part, index)`.
 * @see {@link parseDataPath} for supported path formats.
 */
export function getValueAtDataPath(
  obj: any,
  path: OrArrayOf<string>,
  handleError: (obj: any, part: string, index: number) => any = () => {
    throw new Error(`Invalid path: ${path}`)
  }
): any {
  const parsedPath = parseDataPath(path)
  let index = 0
  for (const part of parsedPath) {
    if (part === '__proto__') {
      return handleError?.(obj, part, index)
    }
    const isObject = obj && typeof obj === 'object'
    if (isObject && part in obj) {
      obj = obj[part]
      index++
      continue
    } else if (isObject && part === '*') {
      // Support wildcards on arrays and objects, and merge the results of
      // nested wildcards:
      const pathNested = parsedPath.slice(index + 1)
      const values = isArray(obj) ? obj : Object.values(obj)
      const hasWildcard = (
        pathNested.includes('*') ||
        pathNested.includes('**')
      )
      return values
        .map(value => getValueAtDataPath(value, pathNested, handleError))
        .flat(hasWildcard ? 1 : 0)
    } else if (part === '**') {
      // Support deep wildcards on arrays and objects:
      const entries = getDeepWildcardEntries(obj, parsedPath.slice(index), [])
      return [...entries.values()]
    }
    return handleError?.(obj, part, index)
  }
  return obj
}
