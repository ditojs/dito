### Behaviour changes

- **auth, objection, drizzle:** `createUsers()` takes
  `properties: { username, hash, lastLogin }` instead of `usernameColumn`,
  `hashColumn` and `lastLoginColumn`, see
  [Upgrading from 9.1 to 9.2](../../docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** User models declare their username property themselves, and
  `static options.usernameProperty` and `passwordProperty` are gone, see
  [Upgrading from 9.1 to 9.2](../../docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** `createUsers()` throws if it is called twice for the same
  model.
