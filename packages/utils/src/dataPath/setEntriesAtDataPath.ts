import { setValueAtDataPath } from './setValueAtDataPath.ts'

/**
 * Sets multiple values at data paths from an entries object.
 *
 * @param obj The object to modify.
 * @param entries Object with data paths as keys and values to set.
 * @returns The modified object.
 * @see {@link parseDataPath} for supported path formats.
 */
export function setEntriesAtDataPath<O>(
  obj: O,
  entries: Record<string, any>
): O {
  for (const [path, value] of Object.entries(entries)) {
    setValueAtDataPath(obj, path, value)
  }
  return obj
}
