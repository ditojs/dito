# API reference

The reference of every public export of the Dito.js packages. For
introductions and examples, see the guides in the [docs](../index.md).

| Package                                             | Description                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [@ditojs/app](./server/index.md)                    | The application, services, storages, base errors and the `dito` command.                                     |
| [@ditojs/server](./server/controllers.md)           | Controllers, actions and the HTTP server, on Hono.                                                           |
| [@ditojs/objection](./server/index.md)              | Models, queries, validation, model controllers and uploads, on Objection.js and Knex.js.                     |
| [@ditojs/drizzle](../../packages/drizzle/README.md) | Models, validation, model controllers and uploads, on Drizzle ORM. Described in its README.                  |
| [@ditojs/auth](./server/auth.md)                    | Users, sessions and logins.                                                                                  |
| [@ditojs/schema](./server/validation.md)            | The keywords of model schemas, their types and their conversion to Zod schemas.                              |
| [@ditojs/admin](./admin/index.md)                   | The admin interface: `DitoAdmin`, view and form schemas, contexts, events and custom types.                  |
| [@ditojs/ui](./ui.md)                               | The public Vue 3 components, helpers and styles that the admin is built with.                                |
| [@ditojs/utils](./utils.md)                         | Helpers for type checks, objects, strings, dates, data paths, timers and promises, for Node.js and browsers. |

All packages are ES modules. Their entry points are listed on each package's
page; anything not documented here is internal. For the changes since 3.x,
see [Upgrading to 4.x](../upgrading-to-4.x.md), since 4.x
[Upgrading to 5.x](../upgrading-to-5.x.md), since 5.x
[Upgrading to 6.x](../upgrading-to-6.x.md), since 6.x
[Upgrading to 7.x](../upgrading-to-7.x.md), since 7.x
[Upgrading to 8.x](../upgrading-to-8.x.md), and since 8.x
[Upgrading to 9.x](../upgrading-to-9.x.md).
