### Behaviour changes

- **objection:** `UserMixin` removes `authenticate()`, `$isLoggedIn()`,
  `$hasRole()`, `$hasOwner()`, `sessionQuery()` and `sessionScope` (use
  `roles`, `user.$is(owner)` and `find` of `createUsers()`), raises the default
  password `minLength` to 8, and throws on setup if `hash` is redefined without
  `hidden: true`. See [Users](../../docs/upgrading-to-8.x.md#users).
- **objection:** `TimestampedMixin` ignores `createdAt` on updates and
  patches, and the undocumented `Model.getNextVersion()` is removed.
