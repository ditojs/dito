import bcrypt from 'bcryptjs'
import { findSession } from './sessions.ts'
import type { AuthUser, UserSource } from './users.ts'

let dummyHash: Promise<string> | null = null

// Resolve to the user with the username and password, or to null. Compare the
// passwords of unknown users against a dummy hash, so that the response time
// doesn't reveal which usernames exist. Usernames and passwords that aren't
// strings are compared like those of unknown users.
export async function verifyLogin<U extends AuthUser>(
  source: UserSource<U>,
  username: unknown,
  password: unknown
) {
  const user =
    typeof username === 'string' && typeof password === 'string'
      ? await source.findByUsername(username)
      : null
  if (user) {
    return (await source.verifyPassword(user, password)) ? user : null
  } else {
    dummyHash ??= bcrypt.hash('', 10)
    await bcrypt.compare(String(password), await dummyHash)
    return null
  }
}

// Log in a stored user. The time of the login ends password reset links.
export async function login<U extends AuthUser>(
  source: UserSource<U>,
  user: U
) {
  const session = findSession()
  if (session?.source.name !== source.name) {
    throw new Error(`Unable to log in '${source.name}' without its session.`)
  }
  await source.setLastLogin(user, new Date())
  session.login(user)
}

// The user keeps the session of the request, and their other sessions end. An
// admin's session may write users of another source.
export async function setPassword<U extends AuthUser>(
  source: UserSource<U>,
  user: U,
  password: string
) {
  await source.setPassword(user, password)
  const session = findSession()
  if (session?.source.name === source.name) {
    session.refreshFingerprint(user)
  }
}
