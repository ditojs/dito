import {
  argon2,
  argon2Sync,
  randomBytes,
  timingSafeEqual,
  type Argon2Parameters
} from 'node:crypto'
import { promisify } from 'node:util'
import bcrypt from 'bcryptjs'
import { tryGetContext } from 'hono/context-storage'
import { HttpError } from '@ditojs/server'
import { limitAttempts, type LimitOptions } from './loginLimits.ts'
import { findSession } from './sessions.ts'
import { getUserHash, type AuthUser, type UserSource } from './users.ts'

// The minimum that OWASP recommends for Argon2id, with the memory in KiB:
const hashSettings = { memory: 19456, passes: 2, parallelism: 1 }
// Hashes are stored with their settings and salt, in the PHC string format:
const hashPrefix = `$argon2id$v=19$m=${
  hashSettings.memory
},t=${
  hashSettings.passes
},p=${
  hashSettings.parallelism
}$`
const hashPattern =
  /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/

const deriveKey = promisify(argon2)

export async function hashPassword(password: string) {
  const parameters = createHashParameters(password)
  return formatHash(parameters, await deriveKey('argon2id', parameters))
}

// For the setter of the `password` property, which can't wait:
export function hashPasswordSync(password: string) {
  const parameters = createHashParameters(password)
  return formatHash(parameters, argon2Sync('argon2id', parameters))
}

let dummyHashes: Promise<[string, string]> | null = null

// Comparisons of bcrypt hashes, which older versions stored, block the main
// thread. So all run one after another, and other requests get their turn in
// between. These are the running and waiting ones:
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
      dummyHashes ??= Promise.all([hashPassword(''), bcrypt.hash('', 10)])
      const [argon2Hash, bcryptHash] = await dummyHashes
      const isValid = typeof password === 'string'
      const text = isValid ? password : ''
      const storedHash = (isValid && hash) || argon2Hash
      const isBcrypt = storedHash.startsWith('$2')
      const matched = isBcrypt
        ? await bcrypt.compare(text, storedHash)
        : await compareArgon2(text, storedHash)
      if (isValid && !!hash && matched) {
        return true
      } else {
        // Failures always run both methods, as the time of a single one would
        // tell which usernames have a bcrypt hash:
        await (
          isBcrypt
            ? compareArgon2(text, argon2Hash)
            : bcrypt.compare(text, bcryptHash)
        )
        return false
      }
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
  const findUser = async (canUpdateHash = true): Promise<U | null> => {
    const user =
      typeof username === 'string' && typeof password === 'string'
        ? await source.findByUsername(username)
        : null
    if (!user) {
      await verifyPassword(password)
      return null
    } else if (await source.verifyPassword(user, password)) {
      // If the hash changed meanwhile, as in another login at the same time,
      // verify the password against the new one:
      return (
        !canUpdateHash ||
        (await updateHash(source, user, password as string))
      )
        ? user
        : findUser(false)
    } else {
      return null
    }
  }

  return limitAttempts(source, username, options, () => findUser())
}

// Only logins know the password, so they replace hashes of older versions.
// Resolve to whether the hash of `user` is still the stored one:
async function updateHash<U extends AuthUser>(
  source: UserSource<U>,
  user: U,
  password: string
) {
  const hash = getUserHash(source, user)
  if (source.setHash && hash && !hash.startsWith(hashPrefix)) {
    if (!(await source.setHash(user, await hashPassword(password)))) {
      return false
    }
    // Apps also verify the password of the logged-in user this way:
    findSession()?.refreshFingerprint(source.name, user)
  }
  return true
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

function createHashParameters(password: string): Argon2Parameters {
  return {
    ...hashSettings,
    message: password,
    nonce: randomBytes(16),
    tagLength: 32
  }
}

function formatHash({ nonce }: Argon2Parameters, key: Buffer) {
  return `${hashPrefix}${encodeBase64(nonce as Buffer)}$${encodeBase64(key)}`
}

// The PHC string format leaves out the padding:
function encodeBase64(buffer: Buffer) {
  return buffer.toString('base64').replace(/=+$/, '')
}

async function compareArgon2(password: string, hash: string) {
  const match = hash.match(hashPattern)
  if (match) {
    const [, memory, passes, parallelism, nonce, encodedKey] = match
    const key = Buffer.from(encodedKey, 'base64')
    return timingSafeEqual(
      key,
      await deriveKey('argon2id', {
        message: password,
        nonce: Buffer.from(nonce, 'base64'),
        memory: +memory,
        passes: +passes,
        parallelism: +parallelism,
        tagLength: key.length
      })
    )
  } else {
    return false
  }
}
