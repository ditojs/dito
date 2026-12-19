### Behaviour changes

- **server, app, admin:** `normalizePaths` moved from `config.app` to
  `createApi()` and `app.normalizePath()` is removed. Path normalization now
  defaults to `true` in both `createApi()` and `@ditojs/admin`'s `api`
  configuration (pass `normalizePaths: false` to opt out), hyphenating static
  route segments while preserving path parameters.
