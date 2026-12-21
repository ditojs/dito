### Behaviour changes

- **auth, objection, drizzle:** `createUsers()` replaces `usernameColumn`,
  `hashColumn`, and `lastLoginColumn` with nested
  `properties: { username?, hash?, lastLogin? }`, see
  [Upgrading from 9.1 to 9.2](../../docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** `UserMixin` no longer adds or types a username property,
  removes `static options.usernameProperty` and
  `static options.passwordProperty`, and `createUsers()` now throws if called
  twice for the same model, see
  [Upgrading from 9.1 to 9.2](../../docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
