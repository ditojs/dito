// https://tools.ietf.org/html/rfc1034#section-3.5
// https://tools.ietf.org/html/rfc1123#section-2
const hostnameRegExp =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[-0-9a-z]{0,61}[0-9a-z])?)*$/i

/**
 * Determines whether the string is a valid hostname.
 */
export function isHostname(str: string): boolean {
  return !!(str && hostnameRegExp.test(str))
}
