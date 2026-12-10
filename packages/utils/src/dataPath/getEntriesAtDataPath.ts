import { parseDataPath } from './parseDataPath.ts'
import { normalizeDataPath } from './normalizeDataPath.ts'
import { getDeepWildcardEntries } from './getDeepWildcardEntries.ts'
import type { OrArrayOf } from '../types.ts'

/**
 * Gets entries at a data path, supporting wildcards (`*` and `**`).
 * `*` matches one level, `**` zero or more levels, or everything inside at
 * the end of the path, like in `.gitignore`.
 *
 * @param obj The object to query.
 * @param path The data path (supports wildcards).
 * @param handleError Optional error handler called when path is invalid.
 * @returns Object with normalized paths as keys and values at those paths.
 * @see {@link parseDataPath} for supported path formats.
 */
export function getEntriesAtDataPath(
  obj: any,
  path: OrArrayOf<string>,
  handleError: (obj: any, part: string, index: number) => any = () => {
    throw new Error(`Invalid path: ${path}`)
  }
): Record<string, any> {
  const parsedPath = parseDataPath(path)

  // Prefix the entries found beneath `path`:
  const prefixEntries = (path: string[], entries: Record<string, any>) =>
    Object.fromEntries(
      Object.entries(entries).map(([key, value]) => [
        normalizeDataPath([...path, key]),
        value
      ])
    )

  let index = 0
  for (const part of parsedPath) {
    const isObject = obj && typeof obj === 'object'
    if (isObject && part in obj) {
      obj = obj[part]
      index++
      continue
    } else if (isObject && part === '*') {
      // Support wildcards on arrays and objects
      const prefix = parsedPath.slice(0, index)
      const pathNested = parsedPath.slice(index + 1)
      return Object.assign(
        {},
        ...Object.entries(obj).map(([key, value]) =>
          prefixEntries(
            [...prefix, key],
            getEntriesAtDataPath(value, pathNested, handleError)
          )
        )
      )
    } else if (part === '**') {
      // Support deep wildcards on arrays and objects:
      return Object.fromEntries(
        getDeepWildcardEntries(
          obj,
          parsedPath.slice(index),
          parsedPath.slice(0, index)
        )
      )
    }
    const res = handleError?.(obj, part, index)
    // Do not add `undefined` results to the resulting entries object.
    return res !== undefined
      ? { [normalizeDataPath(parsedPath)]: res }
      : {}
  }
  return { [normalizeDataPath(parsedPath)]: obj }
}
