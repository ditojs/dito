import { createHash } from 'node:crypto'
import type { Model } from '../models/Model.ts'

// To support multiple user model classes, sessions identify users by both their
// model class name and id:
export function getUserIdentifier(user: Model) {
  return `${user.constructor.name}-${user.$id()}`
}

// Sessions can be stored in cookies, so they store a hash of the password hash,
// not the hash itself:
export function getPasswordFingerprint(hash?: string | null) {
  return hash ? createHash('sha256').update(hash).digest('base64url') : null
}
