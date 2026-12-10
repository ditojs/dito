/**
 * Convert a string from camel-case to a string separated by spaces or a
 * supplied separator string.
 *
 * @param str The string to decamelize.
 * @param {string} [sep=' '] -  The string to separate the decamelized words
 * with.
 */
export function decamelize(str: string, sep = ' '): string {
  return str
    ? str
        .replace(
          // TODO: Once JavaScript supports Unicode property escapes in regexps,
          // switch to better parsing that matches non-ASCII uppercase letters:
          // /([\p{Ll}\d])(\p{Lu})/gu
          // See: https://caniuse.com/?search=Unicode%20property%20escape
          /(^\s+)|(\s+$)|([a-z\d])([A-Z])|(?<=\S)\s+(?=\S)/g,
          (all, leading, trailing, lower, upper) =>
            lower
              ? `${lower}${sep}${upper}`
              : leading || trailing
                ? ''
                : sep
        )
        .toLowerCase()
    : ''
}

/**
 * Converts a camelized string to a string separated by dashes.
 */
export function hyphenate(str: string): string {
  return decamelize(str, '-')
}

/**
 * Converts a camelized string to a string separated by underscores.
 */
export function underscore(str: string): string {
  return decamelize(str, '_')
}
