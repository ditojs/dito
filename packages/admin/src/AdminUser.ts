import type { AdminUser as PublicAdminUser } from '../types/index.d.ts'

// The prototype of the users that the server returns, with their properties:
export default class AdminUser implements PublicAdminUser {
  [key: string]: any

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
