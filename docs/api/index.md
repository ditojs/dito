# API reference

The reference of every public export of the Dito.js packages. For
introductions and examples, see the guides in the [docs](../index.md).

| Package                                                    | Description                                                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [@ditojs/app](./server/index.md)                           | The application: models, queries, validation, services and storages, on Objection.js and Knex.js.            |
| [@ditojs/server](./server/controllers.md)                  | Controllers, actions and the HTTP server, on Hono.                                                           |
| [@ditojs/objection](./server/controllers.md)               | Model controllers and uploads for the models of `@ditojs/app`.                                               |
| [@ditojs/auth](./server/auth.md)                           | Users, sessions and logins.                                                                                  |
| [@ditojs/admin](./admin/index.md)                          | The admin interface: `DitoAdmin`, view and form schemas, contexts, events and custom types.                  |
| [@ditojs/ui](./ui.md)                                      | The public Vue 3 components, helpers and styles that the admin is built with.                                |
| [@ditojs/utils](./utils.md)                                | Helpers for type checks, objects, strings, dates, data paths, timers and promises, for Node.js and browsers. |
| [@ditojs/router](./router.md)                              | A standalone HTTP router.                                                                                    |
| [@ditojs/schema](./server/validator.md#shared-definitions) | The validation definitions that the server and the admin share: formats, keywords and messages.              |

All packages are ES modules. Their entry points are listed on each package's
page; anything not documented here is internal. For the changes since 3.x,
see [Upgrading to 4.x](../upgrading-to-4.x.md), since 4.x
[Upgrading to 5.x](../upgrading-to-5.x.md), since 5.x
[Upgrading to 6.x](../upgrading-to-6.x.md), since 6.x
[Upgrading to 7.x](../upgrading-to-7.x.md).
