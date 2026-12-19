### Behaviour changes

- **auth:** `createUsers()` takes all options of the users: `session.model`
  replaces `session.modelClass` of the adapter, `credentials: true` with a
  model that uses `CredentialMixin` replaces
  `authentication.credentials.modelClass`, and the options of
  `users.defineActions()` move to `createUsers()`, see
  [Users](../../docs/upgrading-to-8.x.md#users).
