# Getting Started with Dito.js Admin

Dito.js Admin renders an admin interface from plain objects, the schemas. You
describe views, lists, forms and fields; the admin loads the data from your
Dito.js Server API, lets users edit it, validates it and saves it back.

This guide builds the admin of a bookshop step by step. The pages of the guide
explain the concepts; the [API reference](../../api/admin/index.md) lists every
option and member.

## How the pieces fit

- The server hosts the admin through `createAdmin()`, and serves the global
  `dito` object with its `api` and `settings`.
- The admin's entry module creates a `DitoAdmin` with your views.
- Views hold fields, e.g. a list of books. Lists open forms to edit their
  items, and forms hold fields.
- Data is loaded from and saved to API resources, e.g. `books` for
  `/api/books`, which the server's model controllers provide.

## Server setup

The admin is a package of its own. Install `@ditojs/admin` with the peer
dependencies that your package manager reports, e.g. Vue. Building the admin,
and serving it in development, needs build tools. Install them as dev
dependencies, so production installs leave them out:

```sh
pnpm add @ditojs/admin
pnpm add -D vite @vitejs/plugin-vue autoprefixer
```

`createAdmin()` of `@ditojs/admin/server` returns the admin as a Hono app.
Route it in the app of `createHono()`, next to the API, see
[A first application](../server/index.md#a-first-application):

```js
// src/server/index.js
import { createAdmin } from '@ditojs/admin/server'

const admin = createAdmin({
  // The path the admin is served at:
  base: '/admin',
  // Passed to the admin as `dito.api`:
  api: {
    url: '/api',
    locale: 'en-US'
  },
  // Passed to the admin as `dito.settings`:
  settings: {
    rootClass: 'bookshop-admin'
  },
  // Who may load the views:
  users,
  authorize: ['editor', 'sales', 'admin'],
  ...(app.config.env === 'development'
    ? { vite: 'admin.vite.config.js' }
    : { dist: 'dist/admin' })
})

hono.route(admin.base, admin)

await serve(hono, { port: 8080, services: [app, admin] })
```

`authorize` protects the files of the admin's `views` folder: `true` lets
anyone load them, a role or a list of roles needs a user with one of them, and
a function decides itself. `users` are the users that it checks, as passed to
`createApi()`: the admin's users log in through their actions, e.g. at
`/api/users`, see [Users](../server/users.md). The rest of the admin, e.g. its
login, is public, also code that the views import from outside of `views`, e.g.
from `forms/`, which can be read without a login.

`settings` holds `rootClass`, a class for the admin's root element, and
`forceDragFallback`, see
[AdminContext](../../api/admin/admin.md#settings).

With `vite`, the configuration of `defineAdminViteConfig()` or the path of
its file, the admin serves its sources through Vite with hot reloading. Only
use it in development, as Vite's own URLs aren't protected. As one of the
`services` of `serve()`, the admin stops Vite along with the server. Without
`vite`, it serves the build in `dist`.

`defineAdminViteConfig()` of `@ditojs/admin/vite` defines the Vite
configuration, for development and for the build. Add `admin.vite.config.js`
to the app's root folder:

```js
// admin.vite.config.js
import { defineAdminViteConfig } from '@ditojs/admin/vite'

export default defineAdminViteConfig({
  // The folder with the admin's sources, `index.html` and `index.js`:
  root: 'src/admin',
  // The path the admin is served at, as in `createAdmin()`, which sets it
  // in development, so only the build reads it:
  base: '/admin',
  // Where the production build of the admin goes:
  build: { outDir: 'dist/admin' }
})
```

It takes `root` and `base`, and Vite options to merge, e.g. `resolve`
aliases. `root` and `build.outDir` are relative to the working directory. It
returns a function that Vite calls with its mode: `vite build` builds the
admin for production, and `createAdmin()` serves its sources for development.
To build the admin, run `vite build --config admin.vite.config.js`. The build
puts the views into a file of their own below `views`, which `authorize`
protects, so keep the views in the `views` folder of `root`. See
[Server and Vite](../../api/admin/server.md) for all options.

## The admin entry

`index.html` in the admin's root folder loads the entry module:

```html
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Bookshop Admin</title>
  </head>
  <body>
    <div id="dito-admin"></div>
    <script type="module" src="/index.js"></script>
  </body>
</html>
```

`index.js` creates the admin. The Vite configuration adds a script to
`index.html` that loads the global `dito` object before it, which is the
default of the `dito` option of `DitoAdmin`. The `api` option is merged over
`dito.api`, so settings that belong to code, like functions, go here.
`api.users` could live in the `api` of `createAdmin()` too:

```js
// src/admin/index.js
import DitoAdmin from '@ditojs/admin'
import '@ditojs/admin/style.css'

new DitoAdmin('#dito-admin', {
  api: {
    users: 'admins'
  },
  views: () => import('./views/index.js')
})
```

See [DitoAdmin](../../api/admin/admin.md) for all options, and
[ApiConfig](../../api/admin/admin.md#apiconfig) for the `api` settings.

## A first view

```js
// src/admin/views/index.js
export * from './books.js'
```

```js
// src/admin/views/books.js
export const books = {
  type: 'view',
  label: 'Books',
  field: {
    type: 'list',
    resource: 'books',
    columns: {
      title: { sortable: true, defaultSort: 'asc' },
      price: {}
    },
    paginate: 25,
    creatable: true,
    editable: true,
    deletable: true,
    form: () => import('../forms/book.js')
  }
}
```

```js
// src/admin/forms/book.js
export const bookForm = {
  type: 'form',
  label: 'Book',
  fields: {
    title: { type: 'text', required: true },
    price: { type: 'number', decimals: 2, prefix: '€', width: '1/2' },
    publishedAt: { type: 'date', width: '1/2' },
    summary: { type: 'textarea', lines: 6 }
  }
}
```

This gives a menu entry "Books", a paginated, sortable table of the books at
`/admin/books`, and a form at `/admin/books/1` that loads `GET /api/books/1`
and saves with `PATCH`. New books are posted to `/api/books`. Leaving a form
with unsaved changes asks first.

## Schemas and callbacks

Almost every option takes either a value or a callback that receives a
[context](./context.md) and returns it. Callbacks run again when the data they
read changes:

```js
stock: {
  type: 'integer',
  // Only shown for books that are for sale:
  if: ({ item }) => item.isAvailable,
  disabled: ({ user }) => !user.hasRole('sales')
}
```

Event handlers are `on…` options, e.g. `onChange()` or `onClick()`, and
receive the context too, see [Events](./events.md).

## Next steps

- [Views](./views.md) and menus, [Lists and objects](./lists.md),
  [Forms](./forms.md) with the clipboard, and [Fields](./fields.md).
- [Buttons](./buttons.md), [Layout](./layout.md) and
  [the context](./context.md) that callbacks receive.
- [Events](./events.md), [Validation](./validation.md),
  [Dirty state](./dirty-state.md), [Nested forms](./nested-forms.md) and
  [Dialogs](./dialogs.md).
- [Forms with properties and widgets](./widgets.md): forms in Vue templates.
- [Custom types](./custom-types.md): your own components and type defaults.

Upgrading from Dito.js 7.x: see [Upgrading to 8.x](../../upgrading-to-8.x.md).
The [API reference](../../api/index.md) links the guides of earlier versions.
