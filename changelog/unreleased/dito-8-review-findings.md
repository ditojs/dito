### New

- **server:** `@ditojs/server` is the new server on Hono: `createHono()` and
  `createApi()` serve controllers that `defineController()` declares, see
  [Controllers](docs/guide/server/controllers.md).
- **objection:** `@ditojs/objection` runs the models of `@ditojs/app` on the
  server: `defineModelController()`, `defineUploads()` and
  `createObjectionAdapter()`.
- **auth:** `@ditojs/auth` has the users of the server: `createUsers()` with
  sessions, passwords, passkeys and TOTP, see
  [Users](docs/guide/server/users.md).
