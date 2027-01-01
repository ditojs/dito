import path from 'path'
import mime from 'mime-types'
import { isString } from '@ditojs/utils'
import type { PlainObject } from '../types.ts'

// Allowed characters for generated asset key extensions: no path or URL
// delimiters, `%`, whitespace or control characters.
export const keyExtensionPattern = '\\.[^\\s\\p{Cc}./\\\\:%?#]*'

export function resolveFileUrl(url: string) {
  return url?.startsWith('file://')
    ? `file://${path.resolve(url.slice(7))}`
    : url
}

export function getExtensionType(name: string) {
  return mime.lookup(name) || 'application/octet-stream'
}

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
