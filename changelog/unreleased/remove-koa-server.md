### Behaviour changes

- **server:** The Koa server is removed, apps serve their requests with
  `createApi()` and `createHono()` of `@ditojs/next`:
  - `Application` no longer extends Koa: `use()`, `callback()`, `listen()`,
    `context`, `proxy`, `server`, `router`, `controllers`, `addRoute()`, the
    controller methods like `addController()` and `getController()`,
    `setupMiddleware()`, `defineAdminViteConfig()` and `loadAdminViteConfig()`
    are gone, as are the options `controllers`, `middleware` and `router`.
    `start()` and `stop()` start and stop the services and the timer of
    `deleteExpiredRecords()`, and `logError()` takes no `ctx`.
  - The controller classes `Controller`, `ModelController`,
    `CollectionController`, `RelationController`, `UsersController` and
    `AdminController`, their types, `ControllerError`, `PasskeyService` and
    `TotpService` are gone. Define controllers with `defineController()` and
    `defineModelController()`, and users with `createUsers()` of
    `@ditojs/auth`.
  - `UserMixin` loses `authenticate(ctx)` and `$isLoggedIn(ctx)`, and
    `Storage` loses `getUploadHandler()`; upload with `defineUploads()` of
    `@ditojs/objection`.
  - `config.server`, `config.admin`, `config.log.requests` and
    `config.log.routes` are gone, and of `config.app` only `normalizePaths`,
    `deleteExpiredRecordsEvery`, `session.modelClass`,
    `authentication.credentials` and `keys` remain. The types `KoaContext`,
    `KoaContextState`, `KoaSession`, `AdminConfig`, `ApiConfig`, `ApiResource`
    and `HttpMethod` are gone.
