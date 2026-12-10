const emailRegExp =
  /^(([^<>()[\].,;:\s@"]+(\.[^<>()[\].,;:\s@"]+)*)|(".+"))@(([^<>()[\].,;:\s@"]+\.)+[^<>()[\].,;:\s@"]{2,})$/i

/**
 * Determines whether the supplied string is a valid email address.
 */
export function isEmail(str: string): boolean {
  return !!(str && emailRegExp.test(str))
}
