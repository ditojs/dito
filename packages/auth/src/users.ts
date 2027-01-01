import type { User } from '@ditojs/server'

// What auth reads of users, beside `id` and `roles`. Their JSON goes out to the
// admin, so it leaves out the hash.
export interface AuthUser extends User {
  // The hash of the password, or null for users without one. Sessions end when
  // it changes.
  hash?: string | null
  // A login changes it, which ends password reset links.
  lastLogin?: Date | string | null
}

// The users of one kind. The package of an ORM implements it.
export interface UserSource<U extends AuthUser = AuthUser> {
  // The users' prefix in sessions and credentials, as in `'<name>-<id>'`.
  name: string
  // Resolves to null for ids that can't be of a user, as of tampered tokens.
  findById(id: string): Promise<U | null>
  findByUsername(username: string): Promise<U | null>
  getUsername(user: U): string
  getHash?(user: U): string | null | undefined
  getLastLogin?(user: U): Date | string | null | undefined
  // Compares passwords also for users without one, so that the response time
  // doesn't tell them apart.
  verifyPassword(user: U, password: unknown): Promise<boolean>
  // Both store the value at once, and set it on `user`.
  setPassword(user: U, password: string): Promise<void>
  setLastLogin(user: U, lastLogin: Date): Promise<void>
  // Replaces the user's hash with one of the same password, and sets it on
  // `user`, unless the stored hash changed since the user was loaded. Resolves
  // to whether it did so.
  setHash?(user: U, hash: string): Promise<boolean>
}

// Read hash / lastLogin through optional source hooks, falling back to the
// standard properties of `AuthUser`:
export function getUserHash<U extends AuthUser>(
  source: UserSource<U>,
  user: U
): string | null | undefined {
  return source.getHash ? source.getHash(user) : user.hash
}

export function getUserLastLogin<U extends AuthUser>(
  source: UserSource<U>,
  user: U
): Date | string | null | undefined {
  return source.getLastLogin ? source.getLastLogin(user) : user.lastLogin
}

// Sessions and credentials name users by their source and id, as `Admin-1`,
// so several sources can share them.
export function getUserIdentifier(source: UserSource<any>, user: AuthUser) {
  return `${source.name}-${user.id}`
}

// Split at the first hyphen only, as ids may hold hyphens, as UUIDs do.
export function parseUserIdentifier(identifier: unknown) {
  const match = String(identifier).match(/^([^-]+)-(.+)$/)
  return match ? { name: match[1], id: match[2] } : null
}
