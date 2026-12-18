import { isString } from '@ditojs/utils'
import type { PlainObject } from '../types.ts'

// Reads add the `url` of the file's storage, so it isn't stored. Signatures are
// removed when files are converted, and dropped here too, as responses add new
// ones. Values that aren't files, such as raw SQL, stay as they are.
export function formatDatabaseFile(file: PlainObject) {
  if (isString(file?.key)) {
    const { url, signature, ...rest } = file
    return rest
  }
  return file
}
