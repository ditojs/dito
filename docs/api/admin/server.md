# Server and Vite

```js
import { createAdmin } from '@ditojs/admin/server'
import { defineAdminViteConfig } from '@ditojs/admin/vite'
```

Two entry points of `@ditojs/admin` run on Node.js: `@ditojs/admin/server`
serves the admin, and `@ditojs/admin/vite` builds it. See
[Server setup](../../guide/admin/index.md#server-setup) for how to use them.

## createAdmin()

```js
const admin = createAdmin(options)
```

Returns the admin as a Hono app, for `hono.route(admin.base, admin)`. It
serves `dito.js`, which sets the
[global `dito` object](./admin.md#globalconfig), and the files of the admin
from `vite` or `dist`. Other paths serve `index.html`, as routes of the admin.
The options, `CreateAdminOptions`:

| Option      | Type                                              | Description                                                                                                                                                                                                                                                                                                                        |
| ----------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base`      | `string`                                          | The path the admin is served at, e.g. `'/admin'`. Required.                                                                                                                                                                                                                                                                        |
| `authorize` | [`Authorize`](../server/controllers.md#authorize) | Who may load the files below `views/`, as in `createApi()`: `true` for anyone, a role or a list of roles, or a function. Denied requests get 401, or 403 with a user. Required.                                                                                                                                                    |
| `users`     | `{ middleware?, getUser }`                        | The users that `authorize` checks, as passed to `createApi()`. Needed for roles. Their middleware runs only on the requests that `authorize` checks.                                                                                                                                                                               |
| `api`       | [`ApiConfig`](./admin.md#apiconfig)               | `dito.api` in the browser.                                                                                                                                                                                                                                                                                                         |
| `settings`  | `object`                                          | `dito.settings` in the browser, see [`settings`](./admin.md#settings).                                                                                                                                                                                                                                                             |
| `vite`      | `InlineConfig \| UserConfigFn \| string`          | The Vite config of development, such as the one of `defineAdminViteConfig()`, or the path of its file. Vite then serves the sources of the admin, which needs the Node server of `@hono/node-server`. Its HMR websocket listens on `server.port`, by default a free one. Vite's own URLs stay open, so only use it in development. |
| `dist`      | `string`                                          | The built admin, served without `vite`.                                                                                                                                                                                                                                                                                            |

It throws without `vite` or `dist`, and for roles in `authorize` without
`users`. The hashed files below `assets/` and `views/` are cached for a year,
the others get `Cache-Control: no-cache`.

The result, `AdminServer`, is the Hono app with these members:

| Member         | Description                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin.base`   | `base`, normalized without a trailing slash, e.g. `'/admin'`, or `''` at the root.                                                             |
| `admin.stop()` | Stops Vite. As one of the `services` of [`serve()`](../server/controllers.md#serve), the admin stops with the server. Returns `Promise<void>`. |

## defineAdminViteConfig()

```js
export default defineAdminViteConfig(config)
```

Defines the Vite config of the admin, for `vite build` and for `vite` of
`createAdmin()`, without loading the app. `config`, `AdminViteConfig`, takes
these keys and further Vite options, which are merged into those of the admin:

| Key            | Type     | Description                                                                                                                           |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `root`         | `string` | The sources of the admin, with `index.html` and `views/`, relative to the working directory. Required.                                |
| `base`         | `string` | The path the admin is served at, as in `createAdmin()`, which sets it itself in development, so only `vite build` reads it. Required. |
| `build.outDir` | `string` | Where the build writes the admin, relative to the working directory.                                                                  |

Returns the function that Vite calls with its mode: `'production'` builds the
admin, and `'development'` serves its sources. The build puts the views into a
chunk of their own below `views/`, which `authorize` of `createAdmin()`
protects, and fails unless the views are in the `views` folder of `root`.
