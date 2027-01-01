import bcrypt from 'bcryptjs'
import { tryGetContext } from 'hono/context-storage'
import { HttpError } from '@ditojs/server'
import { limitAttempts, type LimitOptions } from './loginLimits.ts'
import { findSession } from './sessions.ts'
import type { AuthUser, UserSource } from './users.ts'

// Cost of password hashes and the constant-time dummy hash:
export const hashRounds = 10

let dummyHash: Promise<string> | null = null

// Comparisons block the main thread, so they run one after another, and other
// requests get their turn in between. These are the running and waiting ones:
const maxWaiting = 50
let comparisonCount = 0
let lastComparison: Promise<unknown> = Promise.resolve()

// Compare against a dummy hash for users without a password (e.g. invited
// users) and non-string passwords so response timing does not distinguish them.
// Plain strings only; `String` objects are rejected.
export async function verifyPassword(
  password: unknown,
  hash?: string | null
): Promise<boolean> {
  if (comparisonCount > maxWaiting) {
    tryGetContext()?.header('Retry-After', '5')
    throw new HttpError(503)
  }
  comparisonCount++
  const comparison = lastComparison
    .then(async () => {
      dummyHash ??= bcrypt.hash('', hashRounds)
      const isValid = typeof password === 'string'
      const matched = await bcrypt.compare(
        isValid ? password : '',
        (isValid && hash) || (await dummyHash)
      )
      return isValid && !!hash && matched
    })
    .finally(() => comparisonCount--)
  // The next one also runs after a failed one:
  lastComparison = comparison.catch(() => {})
  return comparison
}

// Resolve to the user with the username and password, or to null. Compare the
// passwords of unknown users against a dummy hash, so that the response time
// doesn't reveal which usernames exist. Usernames and passwords that aren't
// strings are compared like those of unknown users. Throws for clients that
// have to wait.
export async function verifyLogin<U extends AuthUser>(
  source: UserSource<U>,
  username: unknown,
  password: unknown,
  options: LimitOptions = {}
) {
  return limitAttempts(source, username, options, async () => {
    const user =
      typeof username === 'string' && typeof password === 'string'
        ? await source.findByUsername(username)
        : null
    if (user) {
      return (await source.verifyPassword(user, password)) ? user : null
    }
    await verifyPassword(password)
    return null
  })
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
  findSession()?.refreshFingerprint(source.name, user)
}
