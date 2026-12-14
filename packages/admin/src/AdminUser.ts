/**
 * The user of the server's session, with the properties of its model, that is
 * logged in to the admin.
 */
export default class AdminUser {
  [key: string]: any
  declare roles?: string[]

  hasRole(...roles: string[]): boolean {
    if (this.roles) {
      for (const role of roles) {
        if (this.roles.includes(role)) {
          return true
        }
      }
    }
    return false
  }
}
