# Dito.js Drizzle

Dito.js is a declarative web framework with a focus on API driven development,
built on web standards and Vue.js.

Released in 2018 under the MIT license, with support by https://lineto.com/

`@ditojs/drizzle` provides Drizzle ORM models, model controllers, filters,
uploads, authentication adapters, asset maintenance, seeds, and CLI commands
for Dito.js apps running on `@ditojs/server` and `@ditojs/auth`.

It's the package to choose for new apps on PostgreSQL, SQLite or MySQL.
Existing apps and other databases use `@ditojs/objection`, see
[Drizzle or Objection.js](https://github.com/ditojs/dito/blob/main/docs/guide/server/index.md#drizzle-or-objectionjs).

## Installation

Install the packages of the server with their peer dependencies, a PostgreSQL
driver, and `drizzle-kit` for the migrations:

```sh
pnpm add @ditojs/app @ditojs/server @ditojs/drizzle @ditojs/auth \
  hono @hono/node-server zod drizzle-orm@1.0.0-rc.6 pg
pnpm add -D drizzle-kit@1.0.0-rc.6
```

- **Drizzle ORM 1.0 is still a release candidate.** Install the version above:
  without it, you get 0.45, which doesn't work with `@ditojs/drizzle`.
- **PostgreSQL, SQLite and MySQL are supported.** `defineModel()` takes the
  tables of `drizzle-orm/pg-core`, `drizzle-orm/sqlite-core` or
  `drizzle-orm/mysql-core`. On [SQLite](#sqlite), install `@libsql/client`
  instead of `pg`, and on [MySQL](#mysql) `mysql2`. Also read about
  [the differences between them](#differences-between-the-databases).

## Setup

Create a `DrizzleAdapter` with `createDrizzleAdapter()` and register it on your
`Application` via `adapters`:

```ts
import { z } from 'zod'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import {
  createDrizzleAdapter,
  defineModelController
} from '@ditojs/drizzle'
import {
  Asset,
  Author,
  Book,
  Credential,
  Edition,
  Session,
  User
} from './models.ts'

const adapter = createDrizzleAdapter({
  models: { Author, Book, Edition, Asset, User, Session, Credential },
  // `setupModels()` compiles the relations of all models and passes them here
  // so Drizzle's relational queries know them:
  database: relations => drizzle(process.env.DATABASE_URL!, { relations }),
  // The model that stores the assets, and when to delete unused ones:
  assets: {
    model: Asset,
    deleteUnusedAfter: '24h',
    deleteUnsavedAfter: '24h'
  },
  // Interval for cleaning expired sessions and unused assets, or `false`:
  deleteExpiredRecordsEvery: '1h',
  // Custom string formats (Zod schemas) available to column rules:
  formats: {
    isbn: z.string().regex(/^(97[89])?\d{9}[\dX]$/)
  }
})

const app = new Application({
  config: {
    app: { keys: [process.env.APP_KEY!] },
    storages: {
      covers: {
        type: 'disk',
        path: './storage/covers',
        url: 'https://assets.example.com/covers/'
      }
    }
  },
  adapters: { main: adapter }
})
await app.setup()

const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  actions: {
    'get': true,
    'get :id': true,
    'post': true,
    'patch :id': true,
    'delete :id': true
  }
})

const hono = createHono()
hono.route('/api', createApi({ controllers: [books] }))
```

`createDrizzleAdapter()` implements both `ApiAdapter` (`@ditojs/server`) and
`UsersAdapter` (`@ditojs/auth`), derived automatically by
[`createApi()`](https://github.com/ditojs/dito/blob/main/docs/api/server/controllers.md#createapi)
and
[`createUsers()`](https://github.com/ditojs/dito/blob/main/docs/api/server/auth.md#createusers).
On setup it validates all model rules, verifies that every storage referenced by
`model.assets` exists on `app`, and maps the errors of the database, such as
violated constraints, to HTTP errors (`@ditojs/server` converts `ResponseError`
subclasses such as `AssetError` directly).

## Defining Models

`defineModel()` wraps a table from your Drizzle schema with relations, shapes,
validation rules, computed properties, assets, optimistic locking, and hooks:

```ts
import { sql } from 'drizzle-orm'
import { defineModel } from '@ditojs/drizzle'
import * as schema from './schema.ts'

export const Book = defineModel({
  schema,
  table: 'books',
  // Drizzle relational definitions:
  relations: r => ({
    author: r.one.authors({
      from: r.books.authorId,
      to: r.authors.id
    }),
    editions: r.many.editions({
      from: r.books.id,
      to: r.editions.bookId
    }),
    genres: r.many.genres({
      from: r.books.id.through(r.bookGenres.bookId),
      to: r.genres.id.through(r.bookGenres.genreId)
    })
  }),
  // Relations whose rows belong to the parent (created/deleted with it):
  ownedRelations: ['editions'],
  // Automatically sets `createdAt` on insert and `updatedAt` on insert/update:
  timestamps: true,
  // Asset fields keyed by Dito data path (supports `*` and `**` wildcards):
  assets: {
    cover: {
      storage: 'covers',
      maxSize: '5MB',
      extensions: ['jpg', 'png', 'webp'],
      readDimensions: true
    },
    'documents/*': { storage: 'covers' }
  },
  // Computed properties, and what the columns don't say about their values, in
  // `@ditojs/schema` keywords: the type, `nullable` and `required` come from the
  // column. Rules can be stricter, but not `nullable` if the column isn't:
  properties: {
    name: { minLength: 1 },
    slug: { pattern: '^[a-z0-9-]+$', required: false },
    version: { version: true },
    internalNotes: { hidden: true },
    publishedOn: { type: 'date' },
    cover: { type: 'asset', nullable: true },
    documents: { items: { type: 'asset' } },
    editionCount: {
      sql: t => sql<number>`(select count(*)::int from ${schema.editions}
        where ${schema.editions.bookId} = ${t.id})`
    },
    fullTitle: {
      depends: ['name', 'author.name'],
      get: row => `${row.name} — ${row.author?.name ?? 'Unknown'}`
    }
  },
  // Named shapes reusable in `find` and nested `with`:
  shapes: {
    summary: {
      properties: { id: true, name: true, editionCount: true },
      orderBy: { name: 'asc' }
    },
    detail: {
      properties: { id: true, name: true, cover: true, fullTitle: true },
      with: {
        author: { properties: { id: true, name: true } },
        editions: { orderBy: { id: 'asc' } },
        genres: { properties: { id: true, name: true } }
      }
    }
  },
  // Whole-record validation (runs after column rules and graph relations pass):
  validate({ data, database }) {
    if (data.publishedOn && !data.slug) {
      return [{ path: ['slug'], message: 'is required once published' }]
    }
  },
  // Transaction-scoped lifecycle hooks (`items`, optional `stored`, `tx`, `app`):
  hooks: {
    'before:insert'({ items }) {
      for (const item of items) {
        item.slug ??= item.name.toLowerCase().replace(/\s+/g, '-')
      }
    }
  }
})
```

All supported `defineModel()` keys:

- `schema`, `table`: the app's Drizzle schema object and the key of the model's
  `PgTable` in it.
- `relations`: Drizzle `RelationsBuilder` callback (`r => ({ ... })`).
- `ownedRelations`: names of relations whose rows belong to the record (created, updated,
  and deleted with it rather than linked/unlinked by id).
- `timestamps`: when `true`, saves populate `createdAt` and `updatedAt` and
  ignore client-supplied values for them.
- `assets`: map from data path to
  `{ storage, maxSize?, extensions?, readDimensions?, readColorProfile? }`. See
  [`static assets`](https://github.com/ditojs/dito/blob/main/docs/api/server/model.md#static-assets)
  for what they do.
- `properties`: column validation rules (`@ditojs/schema` keywords inferred from
  the Drizzle column's type, nullability, length, enum, and defaults, overridden
  by the rule) plus read-only computed properties with either `sql: t => SQL` or
  `get: row => value` and `depends: [...]`. Property keywords also mark:
  - `version: true`: integer or timestamp column for optimistic locking (at most
    one per model).
  - `hidden: true`: columns or computed properties omitted from serialized
    output and stripped from client writes.
  - `type: 'date'`: columns whose `Date` values serialize as `YYYY-MM-DD`,
    such as timestamps that hold days. Columns of `date(…, { mode: 'date' })`
    do so without it.
- `shapes`: named `Shape` objects (or `() => Shape` factories) with
  `properties`, `with`, `where`, `orderBy`, or a custom `query(db, context)`.
  `where` compares columns and SQL computed properties (`sql: t => SQL`) with
  operators such as `eq`, `in` or `ilike`, combined by `AND`, `OR` and `NOT`,
  and takes SQL for the rest as `RAW`, as Drizzle's relational queries do:
  ``{ RAW: table => sql`...` }``.
- `validate`: whole-record validator receiving
  `{ data, app, adapter, database, options }`. During saves, each node is
  validated shallowly (`options.graph: false`, without its relations); call
  `validateRecord()` (or validate a model-typed JSON property) to run with
  `options.graph: true` and relations attached.
- `hooks`: `'before:insert'`, `'after:insert'`, `'before:update'`,
  `'after:update'`, `'before:delete'`, and `'after:delete'`, each receiving
  `{ items, inputs?, stored?, tx, app }`. For insert and update hooks, `inputs`
  holds each item's incoming node with its relations while `items` holds the
  row's columns.

## Reading, Saving, and Validating Records

Outside a controller's default actions, use the record helpers directly on a
registered model:

```ts
import {
  deleteRecord,
  fetchRecord,
  fetchRecords,
  insertRecord,
  patchRecord,
  serializeResult,
  validateRecord
} from '@ditojs/drizzle'

const book = await fetchRecord(Book, id, 'detail')
const books = await fetchRecords(Book, 'summary', { limit: 20, offset: 0 })
const newId = await insertRecord(Book, { name: 'Dune', editions: [{ name: 'Hardcover' }] })
await patchRecord(Book, newId, { published: true })
await validateRecord(Book, await fetchRecord(Book, newId, 'detail'), { patch: true })
await deleteRecord(Book, newId)
```

- `fetchRecord(Model, id, find?, { database }?)` loads one record through `find`
  and throws `404` if not found;
  `fetchRecords(Model, find?, { database?, limit?, offset? }?)` loads matching
  records.
- `serializeResult(app, value)` formats any records loaded by `@ditojs/drizzle`
  inside `value` (stripping `hidden` properties, formatting dates, and signing
  assets) while leaving plain objects untouched — useful in custom non-model
  controllers.
- `insertRecord(Model, data, { database }?)`,
  `patchRecord(Model, id, data, { database }?)`, and
  `deleteRecord(Model, id, { database }?)` run the full graph save pipeline
  (validation, hooks, timestamps, versions, asset reference counts, and `404` on
  missing ids) as trusted server writes (`fromClient: false`).
- `validateRecord(Model, data, { patch, database }?)` validates the whole graph
  (`options.graph: true`) and throws `ModelValidation` on errors. It trusts
  the files of assets as read from the database, so pass it records loaded
  with `fetchRecord()`, not data that clients sent.
- When `{ database }` is omitted, calls inside a request join the current
  request's database/transaction automatically and fall back to
  `Model.adapter.db` outside requests. From another adapter's request, or inside
  your own `db.transaction()`, pass `{ database }` explicitly.

### Types of Records

`fetchRecord()` and `fetchRecords()` return exactly the fields that the model and
the shape load: columns, computed properties and relations. For related records
and databases, register the app once, next to its models:

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export const models = { Author, Book, Edition }

declare module '@ditojs/drizzle' {
  interface Register {
    models: typeof models
    database: NodePgDatabase
  }
}
```

- `models` types related records by the shapes of their own models. Without it,
  they are untyped.
- `database` types the databases that the options, hooks and queries of models
  receive. Register the type of the driver, not `typeof db`: that one is made
  from the models, which TypeScript can't resolve.
- `RecordOf<typeof Book, 'summary'>`, `RecordData<typeof Book>`, which is what
  saves take, and `Database` name these types for the functions of the app:

  ```ts
  function getLabel(book: RecordOf<typeof Book, 'summary'>, database: Database) {
    // ...
  }
  ```

  `ShapeNameOf<typeof Book>` has the names of its shapes, for functions that take
  one.

- Records are untyped (`Record<string, any>`) where the shape doesn't tell what it
  loads: with a `query` of its own, or in a constant annotated as `Shape`. Write
  `satisfies Shape` instead, which keeps the names. In such constants and in
  shapes written as functions, the names of shapes in `with` need `as const`.
- Helpers around `defineModel()` that return `Model` make records untyped. Declare
  those that don't add relations or properties as `typeof defineModel`.
- Names in the shapes of relations are checked where `find` is written inline, by
  the registered models, except for the `properties` of to-many relations, which
  can be columns of a join table. To load such columns in a to-one relation,
  annotate its shape as `Shape`.
- Functions that take any model and `find` declare them as `model: Model` and
  `find: Shape | string`, without type parameters.

Saves, hooks and controllers are typed by their model too:

- `insertRecord()` and `patchRecord()` refuse unknown names and wrong values of
  columns and relations. What is required is checked when saving, since hooks
  and defaults can fill it in. Unknown names in the rows of to-many relations
  aren't refused, as they can be columns of a join table.
- The `items` and `stored` of hooks have the columns of the table. Before a save,
  each of them can be missing, and dates can be strings, also in `validate()`.
- Actions written directly in the `actions` of a model controller, as functions or
  objects, have the types of its `model` and `find`, and of the registered
  `database`. In `defineAction()`, in the controller's own `authorize` and
  `middleware`, and for the records of relation controllers, the model and its
  records are untyped.
- In these actions, `next()` returns what the default action does, such as the
  record in `patch :id`. The types don't know the mixins of the controller, which
  can return something else.
- Definitions whose `find` or options are only known as `Find` or `ListOptions`
  are declared as `ModelControllerDefinition`, which leaves them untyped.
- Ids have the type of the column called `id`, even if another one is the
  primary key. Without such a column, they are untyped.

## Model Controllers

`defineModelController()` exposes CRUD, relation sub-controllers, filtering,
pagination, uploads, graph/delta saves, and optimistic locking:

```ts
import { z } from 'zod'
import {
  defineListAction,
  defineModelController,
  defineTextFilter
} from '@ditojs/drizzle'

const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  find: 'detail',
  graph: true,
  delta: true,
  uploads: true,
  maxRows: 100,
  filters: {
    name: defineTextFilter(),
    authorId: z.coerce.number().int()
  },
  actions: {
    'get': true,
    'get :id': true,
    'get catalog': defineListAction({ find: 'summary', maxRows: 500 }),
    'post': true,
    'patch :id': async ({ database, next }) => {
      const book = await next()
      return book
    },
    'delete :id': true
  },
  relations: {
    editions: {
      actions: { 'get': true, 'post': true, 'patch :id': true, 'delete :id': true }
    },
    genres: {
      actions: { 'get': true, 'post': true, 'delete :id': true }
    }
  }
})
```

- `get`, `post`, `get :id`, `patch :id`, and `delete :id` have default handlers.
- `get` accepts `filter`, `order` (`order=name desc`), and `range`
  (`range=0,24`) query parameters.
- `find` sets the default `Shape` (or named shape, or `(context) => Shape |
string`) applied to all actions.
- `fetchRecords(options?)` loads the current request's list, or
  `{ results, total }` if the request has a `range`. Handlers that work with
  the records tell them apart with `Array.isArray()`.
  `defineListAction(options?)` declares additional list actions with their own
  `find` and `maxRows` inside the controller's `find`.
- On `:id` actions, `id` is parsed to the type of the model's primary key and
  `fetchRecord()` loads the record through `find` (or throws 404).
- When a property sets `version: true`, record write actions (`patch :id`,
  `delete :id`, and custom `:id` writes) reject stale `Dito-Record-Version`
  headers with `412`; `get :id` also mounts `get :id/record-version` (returning
  `404` when the model has no version property).
- `graph: true` enables nested graph writes (including `#id` / `#ref`
  cross-references) of owned records and of links in foreign keys and join
  tables. To-many relations whose records hold the key need their name, as in
  `graph: { related: ['orders'] }`, see
  [Saving related records](../../docs/guide/server/controllers.md#saving-related-records).
  Related records are only created in owned and in such named relations, and
  single records that hold the key are only saved in owned ones. `delta: true`
  (on the controller or on `patch :id`) accepts delta patches on versioned
  models.
- `relations` mounts nested sub-controllers for to-many relations at
  `:parentId/<relation>` (the parent's `get :id` must define `authorize`).
  Owned relations create and delete children; non-owned relations link and
  unlink by id. Relation controllers inherit `graph`, `delta`, and `transacted`
  (not `find`, `mixins` or the names in `graph.related`), and require the
  parent's `get :id` (and `patch :id` for writes) unless they specify their own
  `authorize`.
- Changing an existing user's username or `password` requires confirmed access
  (including within graph saves) when editing users of the logged-in user's
  model; client writes to `properties.hash` are always ignored, while models
  registered with `createUsers()` accept a write-only `password` property that
  hashes into `properties.hash` and refreshes the active session fingerprint.

## Filters

`filters` maps query parameter names (`?filter=name:"Dune"`, negated with
`?filter=!authorId:3`) to a `Filter`:

- A bare Zod schema matches the column with the same name (`eq` for scalars,
  `in` for arrays).
- `defineFilter({ schema, where })` parses the value with `schema` and returns
  a plain `Where` object (or `undefined` to skip).
- `defineTextFilter(properties?)` supports `'contains'` (default), `'equals'`,
  `'starts-with'`, and `'ends-with'` case-insensitive `ilike` matching across
  one or more columns.
- `defineDateRangeFilter(property?)` accepts an ISO datetime with offset or a
  `[from, to]` tuple (either side may be `''` for open-ended bounds) and
  produces `gte` / `lte` bounds.

```ts
import { z } from 'zod'
import {
  defineDateRangeFilter,
  defineFilter,
  defineTextFilter
} from '@ditojs/drizzle'

const filters = {
  search: defineTextFilter(['name', 'slug']),
  publishedOn: defineDateRangeFilter(),
  status: z.enum(['draft', 'published']),
  inStock: defineFilter({
    schema: z.boolean(),
    where: ({ value }) => (value ? { stock: { gt: 0 } } : { stock: 0 })
  })
}
```

## Uploads and Assets

Model controllers expose multipart upload endpoints for the model's `assets`
when `uploads` is set:

```ts
const books = defineModelController({
  model: Book,
  path: 'books',
  authorize: 'editor',
  uploads: {
    cover: true,
    'documents/*': { maxFiles: 10, maxSize: '2MB' }
  },
  actions: { 'post': true, 'patch :id': true }
})
```

For controllers without a model, attach `defineUploads(adapter, uploads)` to
`mixins`:

```ts
import { defineController } from '@ditojs/server'
import { defineUploads } from '@ditojs/drizzle'

const imports = defineController({
  path: 'imports',
  authorize: 'admin',
  mixins: [
    defineUploads(adapter, {
      'batch/*': { storage: 'covers', maxSize: '10MB', maxFiles: 20 }
    })
  ]
})
```

When an `Asset` model is registered or `assets.model` is set on
`createDrizzleAdapter()`:

- Uploads are signed with `app.keys`, recorded in the asset model's table with `count: 0`,
  and verified on save (signatures are stripped before storing JSON).
- Saving, updating, and deleting records updates asset reference counts inside
  the transaction and rejects saves referencing already-released assets with
  `AssetError` (400).
- Foreign assets arriving without a matching row in the target storage are
  imported automatically before writing the row:
  - Assets from another public storage in the same app are copied under a new
    unique key within `maxSize`. Private ones are refused, see
    [Files of other storages](../../docs/guide/server/storages.md#files-of-other-storages).
  - Server code (including JS/TS seeds) can pass inline
    `AssetFile.create({ name, data })` instances.
  - Plain file objects with a `file://` or `http(s)://` URL matching the
    storage's `allowedImports` (and a generated key when unsigned) are fetched
    without following redirects and stored within `maxSize`.
  - If a save fails after files have been written to storage, those imported
    files are removed during rollback cleanup.
- The adapter exposes `getAssetConfig()`, `getAssetReferences()`,
  `recountAssets()`, `releaseUnusedAssets()`, `findOrphanedFiles()`, and
  `deleteExpiredRecords()`.

## Users and Authentication

Call
[`createUsers()`](https://github.com/ditojs/dito/blob/main/docs/api/server/auth.md#createusers)
from `@ditojs/auth` with the registered user model:

```ts
import { Application } from '@ditojs/app'
import { createUsers } from '@ditojs/auth'
import { createApi, createHono, defineController } from '@ditojs/server'

const adapter = createDrizzleAdapter({
  models: { User, Session, Credential, Book },
  database: relations => drizzle(process.env.DATABASE_URL!, { relations })
})
const app = new Application({ config, adapters: { main: adapter } })

const users = createUsers(User, {
  find: {
    where: { active: true },
    properties: { id: true, username: true, roles: true }
  },
  secrets: [process.env.SESSION_SECRET!],
  // `session.model` defaults to `Session`; `credentials: true` defaults to `Credential`
  // (or pass `{ model }` to name another):
  session: { cookieName: 'app.sess', expiresAfter: '7d' },
  credentials: true,
  // When the properties of users don't have the default names:
  properties: { username: 'email' }
})

const authController = defineController({
  path: 'users',
  mixins: [users.defineActions()]
})

const hono = createHono()
hono.route(
  '/api',
  createApi({
    controllers: [authController, books],
    users
  })
)
```

- Mark the password hash column with `properties: { hash: { hidden: true } }` on
  the user model; client writes to it are always ignored.
- Models registered with `createUsers()` accept a write-only `password` property
  (at least 8 characters, matching `setPassword()`) on inserts, patches and graph
  writes, hashing it into `properties.hash` and never returning it. Changing an
  existing user's `password` (or `properties.username`) requires confirmed
  access and refreshes the active session fingerprint.
- The credential table needs an index on `(userModel, userId)` (and a unique
  index on `(userModel, key)`): deleting a user record removes its credentials
  by `(userModel, userId)`.
- `deleteExpiredRecords()` deletes the expired sessions of the models that
  `createUsers()` uses, and calls `releaseUnusedAssets()` when an asset model is
  configured; the periodic timer (default `'1h'`, max `'24d'`) runs between
  `app`'s `after:start` and `before:stop` events.

## Seeds and the CLI

`@ditojs/app` ships the unified `dito` CLI binary, which runs across all
adapters configured in `app.adapters`. Every command takes a command name and
the path to a module whose default export is the `Application` instance (or a
function returning one). Pass `--adapter=<key>` (matching a key in
`app.adapters`) when an app configures multiple adapters and you want to scope
a command or `console` session to one adapter:

```sh
# Interactive REPL with `app`, `adapter` (or `adapters`), `db`, and models:
dito console ./src/app.ts

# Truncate seeded model tables and load seeds from `<app.basePath>/seeds`:
dito db:seed ./src/app.ts

# Delete expired sessions and release unused assets:
dito db:delete_expired_records ./src/app.ts

# Recompute asset reference counts (or preview with --dry-run):
dito db:recount_assets ./src/app.ts --dry-run

# List or remove files in storage that have no asset row or record reference:
dito db:find_orphaned_files ./src/app.ts --older-than=24h --remove covers

# Print normalized asset configuration as JSON (optionally for named models):
dito db:list_asset_config ./src/app.ts Book Edition
```

Seed files in `<app.basePath>/seeds` can be `.json`, `.js`, or `.ts`:

- Files named after a model (singular or plural, e.g. `authors.json`,
  `books.ts`) export an object or array of records. They route to the owning
  adapter, execute in model order, empty their table and all that refer to it,
  restart its ids, insert through the normal graph save pipeline
  (with full validation, `#id` / `#ref` scheduling, hooks, and foreign asset
  imports), and resync serial sequences when explicit ids are provided.
- Other `.js` / `.ts` files can export a function `(models, adapter) => ...`
  that runs after model data seeds (with multiple adapters, function seeds not
  matching a model name require `--adapter=<key>`).

## Migrations with `drizzle-kit`

Schema migrations are handled directly by `drizzle-kit` and Drizzle's
`migrate()`:

```sh
npx drizzle-kit generate
```

```ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'

const db = drizzle(process.env.DATABASE_URL!)
await migrate(db, { migrationsFolder: './drizzle' })
```

Use `{ withTimezone: true }` on PostgreSQL `timestamp()` columns (such as
`createdAt`, `updatedAt`, `expiresAt`, and `lastLogin`) so `TIMESTAMPTZ` values
round-trip cleanly with JavaScript `Date` instances.

## SQLite

SQLite runs through `@libsql/client`, with the database in a file:

```ts
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'

const client = createClient({ url: 'file:./data/app.db' })
await client.execute('PRAGMA journal_mode = WAL')

const adapter = createDrizzleAdapter({
  models,
  database: relations => drizzle({ client, relations })
})
```

- **The write-ahead log (`WAL`) is needed:** without it, requests that only
  read can fail with status 503 while a save runs.
- **Other drivers,** such as `better-sqlite3`, don't support the transactions
  that saves need, and databases in memory (`:memory:`) can't be read while one
  runs.
- **Use one adapter for each database file,** and its `adapter.db` in your own
  code, since each adapter only knows its own transactions.

Define the columns that Dito.js writes in these modes:

```ts
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const books = sqliteTable('books', {
  id: integer().primaryKey({ autoIncrement: true }),
  // Files, and all other objects and lists:
  cover: text({ mode: 'json' }),
  published: integer({ mode: 'boolean' }).notNull().default(false),
  // Versions and the times of assets need the milliseconds:
  updatedAt: integer({ mode: 'timestamp_ms' }).notNull()
})
```

### Transactions

SQLite only lets one transaction write at a time, so the adapter runs them one
after another, and puts its own writes in the same queue:

- **Write with `db.transaction()`:** a `db.insert()` or `db.batch()` of your own
  outside of it fails with `SQLITE_BUSY` while a transaction runs.
- **Keep transactions short:** all other writes wait for them, also while files
  are imported in a save. After 30 seconds, waiting writes fail with status 503.
- **What is written inside a transaction is rolled back with it,** also sessions
  and credentials, which PostgreSQL stores on their own. Actions that check TOTP
  codes need `transacted: false`, or they fail.
- **Avoid writing from several processes,** such as seeds beside a running
  server. After a write that fails with `SQLITE_BUSY`, `@libsql/client` 0.18 can
  refuse all further ones until the server restarts. If you can't avoid it, set
  the `timeout` of `createClient()` to more milliseconds than the other process
  ever writes for. The server stands still while it waits.

## MySQL

MySQL runs through `mysql2`, with a pool of connections:

```ts
import { drizzle } from 'drizzle-orm/mysql2'
import { createPool } from 'mysql2/promise'

const client = createPool({ uri: process.env.DATABASE_URL })

const adapter = createDrizzleAdapter({
  models,
  database: relations => drizzle({ client, relations })
})
```

- **A pool is needed,** since transactions would mix on a single connection.
- **MySQL 8 is needed.** MariaDB isn't supported.
- **Keep the default `flags` and `charset` of `mysql2`:** without `FOUND_ROWS`,
  saves that change nothing fail with status 404, and text filters need
  `utf8mb4`.

Define the columns that Dito.js writes in these types:

```ts
import { sql } from 'drizzle-orm'
import { datetime, int, json, mysqlTable } from 'drizzle-orm/mysql-core'

export const books = mysqlTable('books', {
  id: int().primaryKey().autoincrement(),
  // Files, and all other objects and lists:
  cover: json(),
  // Versions and the times of assets need the milliseconds:
  updatedAt: datetime({ fsp: 3 })
    .notNull()
    .default(sql`(utc_timestamp(3))`)
})
```

- **Use `utc_timestamp(3)` for defaults,** not `now()`, which stores the time in
  the time zone of the server, while Drizzle reads all times in UTC.
- **Create other ids with `$defaultFn()`,** such as
  `varchar({ length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID())`.
  MySQL doesn't return ids that it creates with a default of its own.
- **Text keys need the collation `utf8mb4_bin`** in the migrations: ids, also
  those of sessions, and both columns of a relation. By default, MySQL takes
  `Key` and `key` for the same, but Dito.js doesn't. Records that refer to `Key`
  as `key` are missing in the relation, and **the next save of the relation
  deletes them** if it owns its records.

### Transactions

- **They read what others have stored meanwhile,** as on PostgreSQL. For the
  default of MySQL, pass `{ isolationLevel: 'repeatable read' }` to
  `db.transaction()`.
- **Don't catch errors of the database inside a transaction:** a deadlock rolls
  back all that was written before it, but lets the transaction go on.
- **Deadlocks fail with status 503,** and nothing of the save is stored. They
  happen when two saves change the same records in a different order.

### Seeds

Seeds first clear the tables that refer to the seeded one. If tables refer to
themselves or to each other, this needs columns that can be null. Otherwise,
MySQL can refuse it, and the seed changes nothing.

## Differences between the databases

|                                       | PostgreSQL                       | SQLite                                     | MySQL                              |
| ------------------------------------- | -------------------------------- | ------------------------------------------ | ---------------------------------- |
| Comparisons and unique keys           | Respect case                     | Respect case                               | Ignore case and accents            |
| `ilike` and text filters              | Ignore case                      | Ignore the case of A–Z only                | Ignore case                        |
| Order of text                         | By the collation of the database | By the codes of characters, `B` before `a` | By the collation of the column     |
| Null values without `first` or `last` | Last, first with `desc`          | First, last with `desc`                    | First, last with `desc`            |
| Values of the wrong type              | Refused                          | Stored, unless the table is `STRICT`       | Refused, unless not in strict mode |
| Lists                                 | Array columns, or JSON           | JSON                                       | JSON                               |
| Keys of JSON objects                  | Sorted with `jsonb()`            | As written                                 | Sorted                             |
| Dates without a time                  | `date()` columns                 | `text()` columns                           | `date()` columns                   |
| Ids after a seed                      | Start again at 1                 | Start again at 1                           | Continue                           |

## Differences from `@ditojs/objection`

- **Declarative models and plain rows:** `defineModel()` wraps a Drizzle
  table rather than subclassing a `Model` class. Queries return plain
  objects and run on Drizzle's `db` / `tx`.
- **Explicit `adapter` for standalone uploads:** `defineUploads(adapter, ...)`
  receives `adapter` explicitly because standalone upload controllers have no
  model (`defineModelController()` reads `model.adapter`, as in Objection).
- **Owned rows deleted explicitly:** Graph updates and deletes remove owned
  child rows explicitly inside the transaction so model hooks, asset reference
  counts, and user credentials run, rather than relying on database
  `ON DELETE CASCADE`.
- **`#ref` cycles checked before writing:** Graph writes are topologically
  scheduled before executing any SQL. Nullable `#ref` cycles are broken with a
  deferred update (running hooks, timestamps, and versions); unbreakable cycles
  and unknown `#ref`s fail with HTTP 400 before touching the database.
- **Saved records as the action finds them:** `post` and `patch :id` answer
  with the record loaded through the action's `find`, as `get :id` does.
  Objection's answers to inserts and graph saves also hold the columns that
  `find` doesn't select, such as foreign keys, from the database's
  `RETURNING *`.
- **Computed properties read what they depend on:** a `get` property loads
  its `depends`, also the related records it reads, so it holds its value
  wherever it is selected. Objection's getters only see what the query loaded,
  and return what they fall back to without it.
- **Shapes select columns, not SQL in their place:** a shape can't select an
  SQL expression under the name of a column, as Objection's `raw(…).as()` can.
  Such values are computed properties with names of their own.
- **Validation errors without the rejected data:** Objection's validation
  errors also send the rejected record as `$.json`; `@ditojs/drizzle` sends the
  errors only.
- **ORM-agnostic shapes and filters:** `Shape` and `FilterWhere` return plain
  data instead of mutating Knex/Objection query builders, and there is no
  `createQuery()` helper on request contexts.
- **Auth models without mixins:** `createUsers()` names the models of the
  sessions and credentials, and the columns of the users, rather than class
  mixins (`UserMixin`, `CredentialMixin`).
- **Migrations through `drizzle-kit`:** Use `drizzle-kit` and Drizzle's
  `migrate()` instead of Knex migration commands.
