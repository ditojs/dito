### New

- **admin:** `createAdmin()` returns its normalized `base` as `admin.base`, to
  mount it with `hono.route(admin.base, admin)`. In development, it sets
  `base` on the Vite config itself, so only `vite build` reads the `base` of
  `defineAdminViteConfig()`.
