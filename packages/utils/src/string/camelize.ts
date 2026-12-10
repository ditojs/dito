/**
 * Converts a string separated by spaces, dashes and underscores to camel-case
 * (`'camelCase'`) or optionally pascal-case (`'CamelCase'`).
 */
export function camelize(str: string, pascalCase = false): string {
  return str
    ? str
        // Trim beginnings and ends
        .replace(/^[-_\s]+|[-_\s]+$/g, '')
        .replace(
          /(^|[-_\s]+)(\w)([A-Z]*)([a-z]*)/g,
          (all, sep, first, upperRest, lowerRest) =>
            `${
              pascalCase || sep ? first.toUpperCase() : first.toLowerCase()
            }${upperRest.toLowerCase()}${lowerRest}`
        )
    : ''
}
