import { createHash } from 'node:crypto'
import { BlockList, isIP, SocketAddress } from 'node:net'
import { tryGetContext } from 'hono/context-storage'
import { isString } from '@ditojs/utils'
import type { DitoEnv } from '@ditojs/server'
import { getClientAddress } from '@ditojs/server/internal'
import { createLimitError } from './authentication.ts'
import type { UserSource } from './users.ts'

// The limits on wrong passwords per client, in memory and per process.

export interface LimitOptions {
  // Whether wrong passwords make their client wait. On by default.
  limitLogins?: boolean
}

interface Attempts {
  count: number
  running: number
  waitUntil: number
  endsAt: number
}

const minute = 60 * 1000
const maxEntries = 10_000
// By client, and by client and username:
const attemptsByKey = new Map<string, Attempts>()

// An app behind a proxy that it doesn't know of sees all its visitors under
// the proxy's address, so private and local addresses have no limits:
const localAddresses = new BlockList()
localAddresses.addSubnet('10.0.0.0', 8)
localAddresses.addSubnet('100.64.0.0', 10)
localAddresses.addSubnet('127.0.0.0', 8)
localAddresses.addSubnet('169.254.0.0', 16)
localAddresses.addSubnet('172.16.0.0', 12)
localAddresses.addSubnet('192.168.0.0', 16)
localAddresses.addAddress('::1', 'ipv6')
localAddresses.addSubnet('fc00::', 7, 'ipv6')
localAddresses.addSubnet('fe80::', 10, 'ipv6')

// Run `verify()`, which resolves to a falsy value for wrong passwords, or
// throw if the client of the running request has to wait. There is no limit
// per username alone, as others could lock users out with it.
export async function limitAttempts<T>(
  source: UserSource<any>,
  username: unknown,
  { limitLogins = true }: LimitOptions,
  verify: () => Promise<T>
): Promise<T> {
  const c = limitLogins ? tryGetContext<DitoEnv>() : undefined
  const client = c && getClient(getClientAddress(c))
  if (!client) return verify()

  const now = Date.now()
  const userKey = `${client} ${hashUsername(source, username)}`
  const userAttempts = getAttempts(userKey, now + 60 * minute)
  const clientAttempts = getAttempts(client, now + 15 * minute)
  const waitUntil = Math.max(userAttempts.waitUntil, clientAttempts.waitUntil)
  if (waitUntil > now) throw createLimitError(c, waitUntil)
  // Leave room in the queue of the comparisons for other clients:
  if (clientAttempts.running >= 5) throw createLimitError(c, now + 1000)

  // Count the attempt before it runs, so that parallel ones see it:
  userAttempts.count++
  userAttempts.endsAt = now + 60 * minute
  if (userAttempts.count >= 5) {
    const minutes = Math.min(2 ** (userAttempts.count - 5), 15)
    userAttempts.waitUntil = now + minutes * minute
  }
  clientAttempts.count++
  clientAttempts.running++
  if (clientAttempts.count >= 50) {
    clientAttempts.waitUntil = clientAttempts.endsAt
  }
  storeAttempts(userKey, userAttempts)
  storeAttempts(client, clientAttempts)
  try {
    const result = await verify()
    if (result) {
      attemptsByKey.delete(userKey)
      releaseAttempt(client, clientAttempts)
    }
    return result
  } catch (error) {
    releaseAttempt(userKey, userAttempts)
    releaseAttempt(client, clientAttempts)
    throw error
  } finally {
    clientAttempts.running--
  }
}

function getAttempts(key: string, endsAt: number): Attempts {
  const attempts = attemptsByKey.get(key)
  return attempts && attempts.endsAt > Date.now()
    ? attempts
    : { count: 0, running: 0, waitUntil: 0, endsAt }
}

function storeAttempts(key: string, attempts: Attempts) {
  // Move the entry to the end, so that the first one is the longest unused:
  attemptsByKey.delete(key)
  if (attemptsByKey.size >= maxEntries) {
    const now = Date.now()
    for (const [key, { endsAt }] of attemptsByKey) {
      if (endsAt <= now) attemptsByKey.delete(key)
    }
    if (attemptsByKey.size >= maxEntries) {
      const [oldestKey] = attemptsByKey.keys()
      attemptsByKey.delete(oldestKey)
    }
  }
  attemptsByKey.set(key, attempts)
}

function releaseAttempt(key: string, attempts: Attempts) {
  attempts.count--
  attempts.waitUntil = 0
  // A newer count can have replaced this one:
  if (attempts.count === 0 && attemptsByKey.get(key) === attempts) {
    attemptsByKey.delete(key)
  }
}

// The client of an address, or null for those without limits. A client has a
// whole /64 network of IPv6 addresses.
function getClient(address = '') {
  const version = isIP(address)
  const family = version === 6 ? 'ipv6' : 'ipv4'
  if (!version || localAddresses.check(address, family)) return null
  // Node shortens the address and writes mapped IPv4 ones with dots:
  const normalized = new SocketAddress({ address, family }).address
  const mapped = normalized.match(/^::ffff:([\d.]+)$/)
  return version === 4
    ? normalized
    : mapped
      ? mapped[1]
      : normalized
          .replace('::', `${':0'.repeat(9 - normalized.split(':').length)}:`)
          .split(':', 4)
          .join(':')
}

// Some databases ignore case, accents and trailing spaces when they look up
// usernames, so all of these count as the same:
function hashUsername(source: UserSource<any>, username: unknown) {
  const name = isString(username)
    ? username.trim().normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase()
    : ''
  return createHash('sha256').update(`${source.name}-${name}`).digest('base64')
}
