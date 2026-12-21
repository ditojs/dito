### New

- **auth:** `createUsers()` takes the models of `@ditojs/drizzle`, without a
  cast, and types their users as the rows of their tables.
- **auth:** `createUsers()` defaults `session.model` to the model named
  `Session` and `credentials: true` to `Credential`, and accepts
  `credentials: { model }` to name another credential model.
- **objection:** `createObjectionAdapter()` accepts `assets: { model }` to name
  the asset model explicitly, defaulting to the model named `Asset`.
- **auth:** `createUsers()` takes `usernameColumn`, `hashColumn` and
  `lastLoginColumn` for users whose columns don't have the default names
  `username`, `hash` and `lastLogin`. With `@ditojs/objection`,
  `usernameColumn` configures authentication while `UserMixin`'s model schema
  still reads `usernameProperty`, see
  [`CreateUsersOptions`](../../docs/api/server/auth.md#createusersoptions).
