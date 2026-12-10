/**
 * Determines whether the supplied string is an absolute url.
 *
 * A URL is considered absolute if it begins with "<scheme>:" or "//"
 * (protocol-relative URL).  RFC 3986 defines scheme name as a sequence of
 * characters beginning with a letter and followed by any combination of
 * letters, digits, plus, period, or hyphen.
 */
export function isAbsoluteUrl(str: string): boolean {
  return !!(str && /^([a-z][a-z\d+.-]*:)|^\/\//i.test(str))
}
