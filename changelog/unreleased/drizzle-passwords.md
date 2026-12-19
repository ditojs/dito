### New

- **drizzle:** User models registered with `createUsers()` accept a write-only
  `password` property (at least 8 characters, also enforced by `setPassword()`)
  on inserts, patches and graph writes, hashing it into `hashColumn`, requiring
  confirmed access on existing users, and refreshing the active session
  fingerprint.

### Fixes

- **drizzle:** `createUserSource()` reads and writes users inside the active
  request transaction from Hono context storage.
