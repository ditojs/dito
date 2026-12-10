import { parseDataPath } from './parseDataPath.ts'
import { normalizeDataPath } from './normalizeDataPath.ts'

/**
 * Resolves `path` relative to `dataPath`, or from the root if it starts with
 * `/`, and resolves its relative tokens (`..` and `.`). Throws if it leads
 * above the root.
 *
 * @returns The normalized data path, without a leading slash.
 * @see {@link parseDataPath} for supported path formats.
 */
export function resolveDataPath(dataPath: string, path: string): string {
  return normalizeDataPath(
    path.startsWith('/')
      ? path
      : [...parseDataPath(dataPath), ...parseDataPath(path)]
  )
}
