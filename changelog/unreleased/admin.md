### Behaviour changes

- **admin:** The admin loads the user from `api.users.self` and authentication
  features from `api.users.capabilities` instead of `api.users.session` and
  `dito.authentication`; `session.logout()` resolves to `true` on any
  successful request. See [Admin](../../docs/upgrading-to-8.x.md#admin).

### New

- **admin:** `createAdmin()` from `@ditojs/admin/server` serves the admin as a
  Hono app (`dist` or `vite`), and `defineAdminViteConfig()` from
  `@ditojs/admin/vite` defines its Vite config without loading the app.
