import path from 'path'

// Allowed characters for generated asset key extensions: no path or URL
// delimiters, `%`, whitespace or control characters.
export const keyExtensionPattern = '\\.[^\\s\\p{Cc}./\\\\:%?#]*'

export function resolveFileUrl(url: string) {
  return url?.startsWith('file://')
    ? `file://${path.resolve(url.slice(7))}`
    : url
}
