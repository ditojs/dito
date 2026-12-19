### Behaviour changes

- **server, app, objection, auth:** The server is split into four packages:
  `@ditojs/app` (renamed from 7.x `@ditojs/server`: `Application`, storages,
  services and base errors), `@ditojs/server` (controllers, actions and the
  Hono HTTP server), `@ditojs/objection` (Objection.js models, mixins, queries,
  validation, model controllers, uploads and the `dito` CLI) and `@ditojs/auth`
  (users, sessions, passwords, passkeys and TOTP). See
  [Packages](../../docs/upgrading-to-8.x.md#packages).
- **app:** The Koa server and its controller classes (`Controller`,
  `ModelController`, `CollectionController`, `RelationController`,
  `UsersController`, `AdminController`, `ControllerError`, `PasskeyService` and
  `TotpService`) are removed, along with `config.server`, `config.admin`,
  `config.log.requests` and `config.log.routes`; of `config.app`, only
  `normalizePaths` and `keys` remain. Serve requests with `createHono()` and
  `createApi()`, see
  [Starting the server](../../docs/upgrading-to-8.x.md#starting-the-server).
- **app:** `app.logger` no longer becomes the request's logger automatically;
  pass `logger` to `createHono()` and run each request with
  `app.requestStorage`, see
  [Starting the server](../../docs/upgrading-to-8.x.md#starting-the-server).
- **app:** `Application` and `useApp()` take no model type parameter (pass it
  to `createObjectionAdapter<Models>()`), and a `ResponseError` with status 500
  or above sends the generic status message unless it sets `expose: true`.
- **app, objection:** Database, model, validation, asset, session, credential
  and `log` settings (`sql`, `schema`, `relations`, `errors.sql` and
  `errors.json`) move from `Application` to `createObjectionAdapter(app, options)`.
  Models expose `Model.adapter`, and `defineUploads()` and the `dito` CLI take
  the adapter instead of the application, see
  [Packages](../../docs/upgrading-to-8.x.md#packages).
- **router:** `@ditojs/router` is no longer released, as `@ditojs/server`
  routes requests with Hono.
- **schema:** `@ditojs/schema` is removed; its formats and keywords are part of
  `@ditojs/admin` and no longer exported for apps.

### New

- **server:** `@ditojs/server` provides `createHono()`, `createApi()`,
  `defineController()`, `defineAction()`, `sendFile()` and `HttpError` on Hono,
  with role and function lists in `authorize`, see
  [Controllers](../../docs/guide/server/controllers.md).
- **app:** `Application` emits `after:setup` after `app.setup()` and exports
  `RequestLocals` for request-scoped locals in `app.requestStorage`.
- **objection:** `@ditojs/objection` provides `createObjectionAdapter()`,
  `defineModelController()` and `defineUploads()`, see
  [Adapter](../../docs/api/server/adapter.md).
- **auth:** `@ditojs/auth` provides `createUsers()` with sessions, passwords,
  passkeys, TOTP and `Session#refreshFingerprint()`, see
  [Users](../../docs/guide/server/users.md).
