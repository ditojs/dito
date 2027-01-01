### Behaviour changes

- **auth, objection, drizzle:** Passwords are stored with Argon2id instead of
  bcrypt, which ignores everything after 72 bytes. Hashes of bcrypt keep
  working, and logins replace them, which ends the user's other sessions once,
  see [Password hashes](docs/guide/server/users.md#password-hashes).
  - Columns for hashes need room for 97 characters.
  - Older versions of Dito.js can't read the new hashes.
  - A `UserSource` of your own keeps its hashes, unless it has `setHash()`.
- **all:** Node.js 24.7 or newer is needed.
