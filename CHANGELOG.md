# Changelog

The changes of each release of Dito.js. For upgrading to a new major
version, see the upgrade guides in `docs/`.

## 9.8.0 (2027-01-01)

### Behaviour changes

- **server, auth:** Changing the `roles` of users in model controllers, and
  creating users with `roles`, needs confirmed access, as changing passwords
  does. The admin asks for it. Other clients get status 403 with
  `confirmationRequired`, see
  [Confirmed access](docs/guide/server/users.md#confirmed-access).
- **server:** Errors with a `status` below 500 but without `expose`, such as
  those of requests to other services, answer with the generic message of their
  status instead of their own. Throw an `HttpError` or a `ResponseError`, or set
  `expose: true`, for messages that clients should see, see
  [Plain errors](docs/guide/server/errors.md#plain-errors).
- **app, objection, drizzle:** Saving a file of a private storage in a field of
  another storage answers 400 instead of copying it. To copy one in server code,
  read it with `storage.readFile()` and save a new file with
  `AssetFile.create()`, see
  [Files of other storages](docs/guide/server/storages.md#files-of-other-storages).
  - Before you change the `storage` of a field away from a private one, move its
    files and their asset records, as saves no longer copy them over.
- **auth, objection, drizzle:** Passwords are stored with Argon2id instead of
  bcrypt, which ignores everything after 72 bytes. Hashes of bcrypt keep
  working, and logins replace them, which ends the user's other sessions once,
  see [Password hashes](docs/guide/server/users.md#password-hashes).
  - Columns for hashes need room for 97 characters.
  - Older versions of Dito.js can't read the new hashes.
  - A `UserSource` of your own keeps its hashes, unless it has `setHash()`.
- **auth:** `confirmedAccess.expiresAfter` of `createUsers()` replaces
  `reconfirmAfter`, which throws now.
- **auth:** Wrong passwords make their client wait: logins and `confirm-access`
  answer 429 with `Retry-After` after 5 wrong passwords for a username, or 50 in
  15 minutes, from the same address, and while 5 passwords of an address are
  compared, see
  [Limits on passwords](docs/guide/server/users.md#limits-on-passwords).
  - Show the message of the answer in login forms of your own.
  - Behind a proxy, set the `proxy` option of `createHono()` to the number of
    proxies, as the limits need the address of the client.
  - Set `limitLogins: false` in `createUsers()` to turn these limits off.
- **auth, objection, drizzle:** Passwords are compared one after another. While
  50 wait, further ones answer 503 with `Retry-After`.
- **auth:** `users.verifyLogin()` throws an `HttpError` in these cases, where it
  only resolved to `null` before.
- **auth:** Password resets by link also remove the user's passkeys, see
  [Password reset](docs/guide/server/users.md#password-reset). TOTP stays.
- **all:** Node.js 24.7 or newer is needed.

### New

- **app, server, objection, drizzle:** `extensions` in the `assets` of models
  and the `uploads` of controllers sets the allowed file extensions, e.g.
  `cover: { storage: 'covers', extensions: ['jpg', 'png'] }`. Uploads of other
  files answer 415, saves that add them fail, and files are stored with the
  type of their extension. See
  [`static assets`](docs/api/server/model.md#static-assets).
- **auth:** `confirmedAccess.propertyChanges` of `createUsers()` names further
  properties of users whose changes need confirmed access.

### Fixes

- **server:** `getClientAddress()` leaves out the port, and the brackets of IPv6
  addresses, that some proxies add in `X-Forwarded-For`.
- **admin:** Once the session expired, uploads ask to log in before they send
  the files, and confirmations of the access end with the login instead of
  asking for the password again and again.

## 9.7.0 (2027-01-01)

### Behaviour changes

- **server, objection, drizzle:** With `graph: true`, `post` and `patch :id` of
  model controllers save what the record owns, and links that only change the
  record itself or a join table. Other relations answer 400 until the controller
  names them, e.g. `graph: { related: ['orders'] }`, see
  [Saving related records](docs/guide/server/controllers.md#saving-related-records).
  In apps with `graph: true`:
  - Name the relations without `owner: true` or `ownedRelations` whose lists or
    single records forms edit, also below owned ones, e.g. `'sets.cuts'`.
  - Set `exclude: true` on lists without a `resource` that forms only show.
  - On Drizzle, single records that hold the key, which saves ignored before,
    can't be named. Make the relation owned, or exclude them.
  - On Objection, also name relations with `graphOptions` that set `added`, or
    `removed` to `'delete'`, and links to records whose id is hidden.
- **app:** Empty strings in `app.keys` throw an error when the application is
  created. Set a secret, or leave `app.keys` out in development.
- **objection:** `post` actions of model controllers ignore client-supplied
  values for database-generated integer primary keys, on the record and on new
  owned records in graphs, matching `@ditojs/drizzle`. Explicit non-generated
  primary keys (such as strings or required ids), seeds, and direct model
  queries stay writable.
- **auth:** `createUsers()` throws if one of its `secrets` is empty or missing,
  e.g. because an environment variable isn't set.
- **admin:** More mistakes in the fields of typed items are type errors:
  - `undefined` as a field of records such as `Record<string, unknown>`, which
    fails when the schema is set up.
  - Forms and callbacks of lists with several types of items, e.g.
    `(Image | Text)[]`, that only accept one of them. Use `forms` for a form per
    type.
- **admin:** `markup` fields only keep links to addresses that TipTap allows:
  relative ones, `http:`, `https:`, `mailto:`, `tel:` and a few more. Links to
  others, e.g. with custom schemes, and links without an address are shown as
  text, and are stored as text once the field is edited.
- **admin:** `login.redirectAfterLogin` only opens `http:` and `https:`
  addresses, relative ones included. With anything else, the views load as
  usual.
- **admin:** `api.resources.member()` encodes `/`, `\`, `?` and `#` in ids, so
  that they stay in one segment of the URL.

### Fixes

- **server:** `createValidationError()` handles field paths matching
  `Object.prototype` property names such as `toString` or `constructor`.
- **server:** The request log encodes control characters in the paths of its
  messages, so that each request stays on one line. The `path` field is
  unchanged.
- **app:** Invalid and incomplete MP4 and MOV files are stored without
  dimensions with `readDimensions`, and the dimensions after boxes with a 64-bit
  size are found.
- **app:** The dimensions of PNM images are only read from the first 4 KB.
- **app:** Uploads with `readDimensions` or `readColorProfile` take less time
  when they arrive in many small chunks.
- **objection:** `post` and `patch :id` of model controllers leave out
  `belongsTo` relations whose foreign key property is hidden or is the model's
  version property.
- **objection:** Relation controllers check the parent's `find` before
  `fetchRecord()` runs inside a child action's `authorize`.
- **admin:** Callbacks inside fields of `any`, `unknown` and `any[]` values, and
  in lists with several types of items, have types instead of an implicit
  `any`.
- **admin:** Schemas of `Record<string, unknown>` and untyped schemas are
  assignable to each other, e.g. `Field<Record<string, unknown>>` and `Field`.
- **admin:** `options.group` works with groups named like properties of objects,
  e.g. `constructor`.
- **utils:** `clone()` copies own `__proto__` properties as own data properties
  without changing the clone's prototype.
- **utils:** `stripHtml()` strips tags in linear time on strings with many
  unclosed `<` characters.

## 9.6.0 (2026-12-31)

### Behaviour changes

- **server:** `createApi()` answers 401 to requests with a `Dito-User` header, as
  the admin sends it, when another user is logged in. `createHono()` allows the
  header for other origins. Apps with CORS middleware of their own need to add
  it to their allowed headers.
- **server, drizzle:** The `user` of handlers has no `null` in its type where
  `authorize` guarantees a user, with roles or type guards, so checks for it can
  show errors of linters. See
  [The type of user](docs/api/server/controllers.md#the-type-of-user).
- **admin:** Some types describe what the code does more precisely, which can
  show errors in apps that relied on them:
  - The `item` in `if` of columns is the one that holds the list.
  - `context.routeQuery` has `null` for parameters without a value.
  - `search` of multiselects needs a `filter`.
  - Callbacks of `prefix` and `suffix` have a typed `item`.
  - Tests that assign `window.dito` need to set `base`, `api` and `settings`.
  - `tabs`, `panels` and `forms` can be promises and functions, so types that
    read their entries, e.g. `FormSchema['tabs'][string]`, no longer work.
- **admin:** The members of the type `CustomComponentEmits` are the arguments of
  the events, as Vue expects them, instead of functions, so types that read them,
  e.g. `CustomComponentEmits['change']`, change.
- **admin:** Without an item type, `SchemaContext['item']` is `any` instead of
  an object with any keys. Types that use it as such an object need
  `Record<string, any>` instead.
- **admin:** The types no longer accept `path` in the tabs of views, which had no
  effect.
- **admin:** A loaded page belongs to one user, see
  [`session`](docs/api/admin/admin.md#session):
  - Once the session expired, the user, the views and unsaved changes stay while
    the admin asks to log in, also when the login is cancelled.
  - When another user logs in, the admin loads its start page. Waiting saves
    aren't sent in the name of the other user anymore, also when they logged in
    in another tab, which a message tells.
  - `logout()` asks about unsaved changes and loads the start page. Code after
    it may not run anymore.
- **admin:** `context.user` of schema callbacks isn't `null` anymore, so checks
  for it can go. Only fields of the login dialog have no user before the first
  login.
- **drizzle:** `next()` has a type in the default actions of model controllers,
  so casting its result to an unrelated type can show an error.

### New

- **server:** Apps can type the signed-in `user` of all their controllers, by
  adding `user` to the interface `DitoVariables`.
- **server:** Functions of `authorize` can be type guards that type `user`, and
  `authorize` accepts readonly lists.
- **auth:** `users.isSelf` is a type guard for `user`.
- **admin:** `TabSchema` types the tabs of forms, views and sections, e.g. to keep
  them in files of their own.
- **drizzle:** `ShapeNameOf` has the names of the shapes of a model, to type
  functions that take one and return `RecordOf`.
- **drizzle:** `next()` returns the typed records in `get`, `post`, `get :id` and
  `patch :id` of model controllers, and `{ count: number }` in `delete :id`.

### Fixes

- **admin:** The types accept more of what already works:
  - Field types that apps add to `SchemaByType` in `buttons`, and `false` for
    the default buttons of forms.
  - Views, `items` of menus, `tabs`, `panels`, and `forms` of lists and objects
    that are loaded with `import()`.
  - Handlers of native events such as `onKeydown()`, `style` of affixes, and
    `paragraph` in `nodes` of markup fields.
  - `headers`, and booleans and missing values in the `query` of requests.
  - Callbacks of `itemLabel`, `thumbnailUrl`, `range` and the `filter` of scopes
    that return nothing.
- **admin:** `context.request()` with `cache` no longer shares the answers of
  requests that only differ in their `headers`.
- **admin:** The types have `context.api` with its defaults, and `base`, `api`
  and `settings` of the global `dito`, as always set.
- **admin:** `defineEmits<CustomComponentEmits>()` types the events of custom
  components, instead of refusing all of them.
- **admin:** Forms with an `$Item` accept the result of `defineField<Item>()` for
  texts, numbers and booleans, without naming the type of the field.
- **admin:** The types accept more of what already works: `if` and `path` of
  menus, the widths `'>auto'` and `'calc(50% - 8px)'`, `heading: false` in `nodes`
  of markup fields, and `trim` in code fields.
- **admin:** Views and forms whose callbacks annotate their context, e.g. as
  `SchemaContext<Item>`, are accepted where schemas have no item type, such as
  the `views` of the admin.
- **admin:** The types of callbacks for `options` accept `null` and `undefined`,
  those of `class` in columns accept objects, and `resetItem()` and
  `mergeItem()` return the type of `item`.

## 9.5.0 (2026-12-30)

### Behaviour changes

- **admin:** The types give callbacks the same `item` as at runtime, see
  [Which item a context describes](docs/api/admin/context.md#which-item-a-context-describes).
  Callbacks that relied on the wrong type show type errors:
  - In array properties, fields other than lists and trees receive the item
    that has the property, e.g. with `type: 'multiselect'`.
  - The options of lists, objects and trees about themselves, like `if`,
    `creatable` and `paginate`, and the fields in their `panels` receive the
    item that holds them. Name it as `ListSchema<Item, Parent>`, else it is
    `any`.
  - `render()`, `downloadUrl()` and `thumbnailUrl()` of uploads in array
    properties receive the array of files.
- **admin:** In fields that hold a related item, the types refuse `multiple`,
  `searchable`, `stayOpen` and `taggable` with `type: 'select'`, as in other
  fields. Use `type: 'multiselect'` instead. There, the `item` in their
  callbacks is typed instead of `any`.
- **drizzle:** On MySQL, conditions that compare numbers with other text, such
  as `{ stock: { ne: 'abc' } }`, fail with status 400, as on PostgreSQL. They
  found nothing before.
- **drizzle:** In `defineModelController()`, the types give actions written as
  objects, such as `{ authorize, handler }`, the types of the `model` and `find`,
  as functions already have. `database` has the type that the app registers. Both
  were `any` or the type of any model, so mistakes in them show type errors.

### New

- **admin:** Apps add the schemas of their own field types to `SchemaByType`, so
  that `Field` and `Fields` accept them, see
  [`defineType()`](docs/api/admin/types.md#definetype).

### Fixes

- **server:** In `defineAction()`, the types keep the variables of model
  controllers, such as `model`, next to middleware that is defined elsewhere.
- **server, auth, objection, drizzle:** The peer dependency `hono` is `^5.0.6`.
- **app:** Unused assets are deleted in batches. On SQLite with Drizzle, the
  deletion failed when there were more than a few hundred, and kept failing.
- **admin:** The types accept more schemas that already work:
  - numbers and `{ text }` as results of `render()`
  - all options of multiselects that hold a related item, such as `search`
  - `{ label, value }` as results of `search`
- **admin, ui:** The peer dependency `reka-ui` is `^2.13.1`.
- **schema:** The types accept `properties` with only some of the keys next to
  `values`, e.g. `{ values: true, properties: { title: { minLength: 1 } } }`.
- **utils:** `isString()` narrows to `string` instead of `string | String`.
- **drizzle:** The types refuse a `find` of relation controllers that names
  unknown shapes or relations of the related model.
- **drizzle:** On SQLite, records of tables that declare an integer key with
  `primaryKey({ columns: [table.id] })` can be created without an id. As for
  other ids that the database creates, those sent by clients are ignored.
- **drizzle:** Conditions on boolean columns take the texts `'true'` and
  `'false'` on SQLite and MySQL too, and refuse others. On SQLite, `'false'`
  found the records with `true`.

## 9.4.2 (2026-12-26)

### Behaviour changes

- **admin, ui:** Escape in a date or time field with a closed popup cancels the
  dialog around it, as in other fields. An open popup still closes first.
- **admin, ui:** Date fields accept days while typing that the month doesn't
  have, such as 31 November, and change them to its last day when the focus
  leaves the field.
- **build:** `sass` is `^2.3.0`, which refuses compound selectors without
  whitespace between them, such as `[class]a`.
- **drizzle:** Rules with `items` or `tuple` for Postgres array columns also
  check what the column says about each item: its type, format, allowed values
  and length. What the rule sets itself takes precedence. Before, invalid items
  were refused by the database, or saved where it takes or converts them, such as
  other values than those of an `enum`.

  Rules for items that are lists themselves need `type: 'array'` or `items` if
  the column is declared as `array().array()`, which Drizzle takes for a single
  list. Better declare such columns as `array('[][]')`.

### Fixes

- **server, auth, objection, drizzle:** The peer dependency `hono` is `^5.0.5`.
- **admin, ui:** The peer dependency `reka-ui` is `^2.13.0`, and `vue-router` is
  `^5.7.7`.
- **schema:** The types refuse `minItems` and `maxItems` next to the `tuple` of
  a list, which can't be converted.
- **schema:** The types accept `type: 'asset'` only for objects that can have a
  `key` and a `name`, as files do, instead of for all objects.
- **schema:** The types accept more schemas that already work:
  - shared schemas, such as a `Schema<string>`, for optional and nullable values
  - `default: 'now()'` for `Date`
  - any schema for `unknown` values
  - `items` next to the `tuple` of open tuples, such as `[string, ...number[]]`
- **schema:** `validate()` no longer types its `data` as possibly `null` or
  `undefined`, since it isn't called for missing values. Schemas that take any
  value, such as `{ validate }` alone, still call it for `null`.
- **drizzle:** Lists within lists are checked by what their column says, if it is
  declared as `array('[][]')`. Without a rule, they were refused.
- **drizzle:** In handlers of model controllers, `fetchRecords()` is typed as
  `{ results, total }` too, which it returns for requests with `range`. Check
  with `Array.isArray()` before using it as a list.
- **drizzle:** Controllers whose `find` returns either the name of a shape or a
  shape type their records by both, instead of with all columns.
- **drizzle:** The types refuse unknown shapes, properties and relations also in
  the `with` of an inline `find`, and controllers for to-one relations. To load
  columns of a join table in a to-one relation, annotate its shape as `Shape`.

## 9.4.1 (2026-12-25)

### Behaviour changes

- **drizzle:** `tuple` rules of Postgres array columns refuse lists with more
  items than the tuple has. Add `items` to the rule to allow further ones.

### Fixes

- **admin:** `defineField()` returns the schema of the field's type instead of
  any field. Spreading several shared fields into one no longer slows down
  type checking or fails with TS2590.
- **schema:** The types accept `type: 'asset'` for columns and properties that
  are typed as files, such as `AssetFileObject`.
- **schema:** The types accept `tuple` for lists of any length, such as
  `number[]`.
- **drizzle:** Records of models of the type `any` are untyped again, instead
  of refusing the names of shapes and typing lists of related records as one.

## 9.4.0 (2026-12-25)

### New

- **drizzle:** `fetchRecord()` and `fetchRecords()` return records typed by the
  model and the shape. Register the models and the database of the app to type
  related records and databases too, and name the types with `RecordOf` and
  `Database`, see
  [Types of Records](https://github.com/ditojs/dito/tree/main/packages/drizzle#types-of-records).
  Nothing changes at runtime, but type checks can report new errors in apps.
- **drizzle:** `insertRecord()` and `patchRecord()` check the names and values of
  what they save, `RecordData` names its type, and hooks and the handlers of
  model controllers are typed by their model.

## 9.3.0 (2026-12-24)

### New

- **drizzle:** Models also take the tables of MySQL 8, through `mysql2`, see
  [MySQL](https://github.com/ditojs/dito/blob/main/packages/drizzle/README.md#mysql).
- **drizzle:** Models also take the tables of SQLite, through `@libsql/client`,
  see
  [SQLite](https://github.com/ditojs/dito/blob/main/packages/drizzle/README.md#sqlite).

## 9.2.2 (2026-12-23)

### Behaviour changes

- **drizzle:** `defineModel()` refuses properties that are `nullable: true`
  while their column is `notNull()`. Their `null` passed validation and only
  failed in the database.

### Fixes

- **admin:** The backup codes show no resize handle in apps that make their
  textareas resizable through `api.defaults`.

## 9.2.1 (2026-12-23)

### Behaviour changes

- **drizzle:** Asset files are stored without their `url`. Dito's loading
  functions, save hooks and asset lookups set the `url` that the storage has
  now. Rows that apps read directly, such as with `db.select()`, have no `url`
  on newly saved files.

### Fixes

- **server:** The type of `sendFile()` takes any `Buffer`, such as those of
  `readFile()` of storages.
- **drizzle:** Lists of more than 65,535 records load their relations, instead
  of failing with a database error.
- **drizzle:** Graph saves support relations to a single record `through`
  another table: a reference links the record, and `null` unlinks it.
- **drizzle:** Graph patches only validate the rows that change, and only write
  their changed columns. Defaults no longer end up in columns that the save
  doesn't touch.
- **drizzle:** `validateRecord()` accepts stored files whatever their `url` is.
  Saves still check the files and foreign URLs that they get.

### Internal

- **utils:** Data paths with `**` skip plain values, which makes loading records
  with files in rich text faster.

## 9.2.0 (2026-12-22)

**Drizzle is the future of Dito.js.** The new `@ditojs/drizzle` runs models,
controllers, uploads and users on [Drizzle ORM](https://orm.drizzle.team). It's
in active development. `@ditojs/objection` keeps working in 9.x, so apps can
switch when they're ready. See the
[README of `@ditojs/drizzle`](packages/drizzle/README.md) for how it works and
how it differs from Objection.js:

- Models are plain declarations on top of a typed Drizzle schema, instead of
  classes.
- Queries return plain objects.
- Shapes and filters are plain data and no longer depend on a query builder.

### Behaviour changes

- **server:** The interface `Adapter` is now called `ApiAdapter`.
- **app, objection, drizzle:** Files without a `key` from clients are rejected
  with `Invalid asset file`, instead of errors about their signature or key.
- **objection:** User models declare their username property themselves, and
  `static options.usernameProperty` and `passwordProperty` are gone, see
  [Upgrading from 9.1 to 9.2](docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** `createUsers()` throws if it is called twice for the same
  model.
- **objection:** Saving a file that was released in the meantime fails with
  `Unable to reference released asset`, instead of
  `Unable to import asset from foreign source`.
- **objection:** `stop()` of the adapter returns a promise, which waits for a
  running cleanup of expired records.
- **objection:** The shape key `query` is now called `modify`, without an
  alias: rename it in `find`, `static shapes` and `find()`, see
  [Upgrading from 9.1 to 9.2](docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** Invalid `range`, `order` and other list parameters throw an
  `HttpError` with status 400 instead of a `QueryBuilderError`, and `order`
  rejects additional words.
- **objection:** `$verifyPassword()` only accepts plain strings, and takes as
  long for other values as for wrong passwords.
- **auth, objection, drizzle:** `createUsers()` takes
  `properties: { username, hash, lastLogin }` instead of `usernameColumn`,
  `hashColumn` and `lastLoginColumn`, see
  [Upgrading from 9.1 to 9.2](docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **drizzle:** Custom `get :id` actions respond with 404 for records that
  `find` of the controller doesn't find, as the other record actions do.

### New

- **objection:** Names of filters can contain other characters than letters,
  digits and underscores, such as `created-at`.

### Fixes

- **app:** Values that aren't objects at asset paths respond with 400 instead
  of 500.
- **objection:** Imports of unsigned files, such as content pasted from another
  environment, reuse a stored file with the same key and content, instead of
  storing a copy.
- **objection:** `maxSize` also applies to imported files with inline `data`.
- **objection:** The cleanup of expired records no longer starts while the last
  one is still running.
- **objection:** The default `get :id` runs one query instead of two.
- **objection:** Properties of `type: 'asset'` holding a single asset are
  stored and read as JSON also on databases without JSON columns, such as
  SQLite.
- **auth:** `aaguids` is `^0.0.76`, which names newer passkey authenticators.
- **admin:** Multiselects get as narrow as their `width`, so that two of
  `width: '1/2'` fit next to each other in the sidebar.
- **build:** `sass` is `^2.2.0`.
- **drizzle:** Imports reuse a stored file with the same key and content, take
  attributes such as `width` from the stored file instead of the client, and
  reject invalid files in free-form JSON.

## 9.1.0 (2026-12-21)

### Behaviour changes

- **server:** `createApi()` now derives its adapter from its model controllers
  (or from `users` when there are no model controllers) and throws if
  controllers mix adapters or conflict with an explicit `adapter`. Pass
  `adapter` only for APIs without model controllers or `users`, see
  [Upgrading to 9.x](docs/upgrading-to-9.x.md#application-adapters).
- **server, objection:** The variables of model controllers, `model`,
  `createQuery()`, `fetchRecords()`, `id`, `fetchRecord()` and `parentId`, are
  typed only in the callbacks of model controllers and their relations, no
  longer in all contexts. Mixins that read them are typed as
  `MixinDefinition<ModelVariables>`, and plain controllers refuse them.
- **server:** `Middleware` is no longer Hono's `MiddlewareHandler`: its
  `c.set()` and `c.get()` also take the variables of the controller, such as
  `c.set('model', …)` in model controllers. Hono middleware still passes.
- **app, objection:** Adapters are now registered explicitly via
  `new Application({ adapters })` and exposed on `app.adapters`.
  `createObjectionAdapter()` no longer takes `app` as its first argument or
  registers the adapter itself. `adapter.app`, `Model.app` and `model.$app`
  throw until the adapter is passed to `new Application()`, so create the
  adapter first, see
  [Upgrading to 9.x](docs/upgrading-to-9.x.md#application-adapters).
- **app, objection:** Consolidate duration parsing into `@ditojs/app`
  and reject non-finite (`Infinity`, `NaN`) and non-string duration values in
  `checkDuration()`.
- **app, objection:** The `dito` CLI moved from `@ditojs/objection` to
  `@ditojs/app`, which apps now need as a dependency. Every command, including
  Knex migrations, takes the path to the module whose default export is the
  `Application` instance (e.g. `./src/server/app.js`). Update `package.json`
  scripts that previously passed `./src/server/adapter.js` or
  `./config/index.js`, see
  [Upgrading to 9.x](docs/upgrading-to-9.x.md#unified-dito-cli).
- **app, objection:** Unsigned foreign asset imports whose key collides
  with an existing asset are always re-fetched under a new key instead of
  reusing the stored asset.
- **objection:** `UserMixin` no longer falls back to auto-discovering a single
  `CredentialMixin` model when deleting users; configure `credentials` in
  `createUsers()` or name the model `Credential`. Removed the unused
  `UserMixin.credentialClass` static property.
- **objection:** `createObjectionAdapter()` with an `assets` option now throws
  at startup when no `Asset` model is registered and `assets.model` is not set
  (8.1 skipped asset handling silently).
- **auth:** `createUsers()` now derives its adapter from the user model and no
  longer accepts an `adapter` option, see
  [Upgrading to 9.x](docs/upgrading-to-9.x.md#application-adapters).

### New

- **server:** `defineMixin()`, `defineAction()` and the types of definitions
  and contexts, such as `MixinDefinition`, `RequestContext` and `Middleware`,
  take the variables of the controller as their last type argument.
- **app:** `ApplicationAdapters` interface for module augmentation to type
  `app.adapters`, matching `ApplicationServices` and `ApplicationStorages`.
- **app:** The unified `dito` CLI runs across all adapters registered on the
  application, supports `--adapter=<key>` to scope any command or `console`
  session, exposes `adapters` in `dito console` when multiple adapters are
  registered, and coordinates `findOrphanedFiles()`, `recountAssets()`, and
  `releaseUnusedAssets()` across adapters sharing storages or asset tables.
- **objection:** `ModelVariables`, the variables of model controllers, and
  `RelationVariables`, those of relations, with `parentId`.
- **objection:** `createObjectionAdapter()` accepts `assets: { model }` to name
  the asset model explicitly, defaulting to the model named `Asset`.
- **auth, objection:** `createUsers()` accepts `minPasswordLength`,
  applied to model writes, `setPassword()` of the built-in adapters, and
  password change/reset actions, never at login. Without it, the user model's
  own minimum holds (`8` by default).
- **auth:** `createUsers()` defaults `session.model` to the model named
  `Session` and `credentials: true` to `Credential`, and accepts
  `credentials: { model }` to name another credential model.
- **auth:** `createUsers()` takes `usernameColumn`, `hashColumn` and
  `lastLoginColumn` for users whose columns don't have the default names
  `username`, `hash` and `lastLogin`. With `@ditojs/objection`, `hashColumn`
  and `lastLoginColumn` only take these defaults, and `usernameColumn`
  configures authentication while `UserMixin`'s model schema still reads
  `usernameProperty`, see
  [`CreateUsersOptions`](docs/api/server/auth.md#createusersoptions).
- **drizzle:** `@ditojs/drizzle` adds models, model controllers and an adapter
  on Drizzle ORM, with `defineModel()`, `defineModelController()`,
  `defineListAction()`, `defineUploads()`, `defineFilter()`,
  `defineTextFilter()`, `defineDateRangeFilter()`, `fetchRecord()`,
  `fetchRecords()`, `insertRecord()`, `patchRecord()`, `deleteRecord()`,
  `validateRecord()` and `createDrizzleAdapter()`. It is in development and not
  yet ready for use.

### Fixes

- **app:** `dito db:seed` skips `.d.ts` declaration files in `seeds/`.

## 8.1.0 (2026-12-20)

### Behaviour changes

- **server, auth, objection:** The peer dependency `hono` is `^5.0.3`, so apps
  update `hono` to 5. Apps that import from `hono` themselves check its
  [migration guide](https://github.com/honojs/hono/blob/main/docs/MIGRATION.md).
- **objection:** The peer dependency `objection` is `^4.4.6`.
- **admin:** The peers require their latest versions, e.g. `vue-router`
  `^5.7.6`, `vue` `^3.5.48` and the `@tiptap` packages `^3.35.3`.
- **admin:** Its optional peer `hono` takes `^4.13.14 || ^5.0.3`.
- **build:** `sass` is `^2.1.0`, which compiles the styles of apps' admins
  unless they bring their own `sass` or `sass-embedded`. Sass 2 removes `/` as
  division outside `calc()` (use `math.div()`), the global color functions
  such as `lighten()`, `darken()` and `transparentize()` with their
  `sass:color` equivalents, `@elseif` and `meta.feature-exists()`, see its
  [changelog](https://github.com/sass/dart-sass/blob/main/CHANGELOG.md#200).

### Fixes

- **objection:** Assets whose file content is replaced store its new `size`
  also without `readDimensions` or `readColorProfile`, so files that reuse
  the asset no longer take the old one.
- **objection:** A controller's `resolveId` runs once per request, also for
  record actions with an `authorize` function, which called it twice.

## 8.0.0 (2026-12-19)

### Behaviour changes

- **server, app, objection, auth:** The server is split into four packages:
  `@ditojs/app` (renamed from 7.x `@ditojs/server`: `Application`, storages,
  services and base errors), `@ditojs/server` (controllers, actions and the
  Hono HTTP server), `@ditojs/objection` (Objection.js models, mixins, queries,
  validation, model controllers, uploads and the `dito` CLI) and `@ditojs/auth`
  (users, sessions, passwords, passkeys and TOTP). See
  [Packages](docs/upgrading-to-8.x.md#packages).
- **server, app, admin:** `normalizePaths` moved from `config.app` to
  `createApi()` and `app.normalizePath()` is removed. Path normalization now
  defaults to `true` in both `createApi()` and `@ditojs/admin`'s `api`
  configuration (pass `normalizePaths: false` to opt out), hyphenating static
  route segments while preserving path parameters.
- **app:** `allowedImports` matches import URLs in their canonical form, so
  encoded `..` and `\` can't step outside a pattern; hosts are lowercased, and a
  pattern for a bare origin needs its trailing slash.
- **app:** Disk storages with `nestedFolders` reject keys that are shorter than
  2 characters or contain `/` or `\`.
- **app:** S3 uploads without a type from the client are examined for their
  type up to 8 MB; longer files without a detected type are stored as
  `application/octet-stream`.
- **app:** The Koa server and its controller classes (`Controller`,
  `ModelController`, `CollectionController`, `RelationController`,
  `UsersController`, `AdminController`, `ControllerError`, `PasskeyService` and
  `TotpService`) are removed, along with `config.server`, `config.admin`,
  `config.log.requests` and `config.log.routes`; of `config.app`, only `keys`
  remains. Serve requests with `createHono()` and `createApi()`, see
  [Starting the server](docs/upgrading-to-8.x.md#starting-the-server).
- **app:** `app.logger` no longer becomes the request's logger automatically;
  pass `logger` to `createHono()` and run each request with
  `app.requestStorage`, see
  [Starting the server](docs/upgrading-to-8.x.md#starting-the-server).
- **app:** `Application` and `useApp()` take no model type parameter (pass it
  to `createObjectionAdapter<Models>()`), and a `ResponseError` with status 500
  or above sends the generic status message unless it sets `expose: true`.
- **app, objection:** Database, model, validation, asset and `log` settings
  (`sql`, `schema`, `relations`, `errors.sql` and `errors.json`) move from
  `Application` to `createObjectionAdapter(app, options)`.
  Models expose `Model.adapter`, and `defineUploads()` and the `dito` CLI take
  the adapter instead of the application, see
  [Packages](docs/upgrading-to-8.x.md#packages).
- **app, objection:** `readDimensions` and `readColorProfile` also read
  attributes of imported, copied, created and replaced files
  (`storage.addFile()` accepts the asset config), see
  [Uploads](docs/upgrading-to-8.x.md#uploads).
- **app:** `readFile()`, `listKeys()` and `listFiles()` throw `AssetError` on
  storages that don't implement them instead of resolving to `undefined`.
- **app, objection:** Published TypeScript declarations are generated from the
  sources; see [Types](docs/upgrading-to-8.x.md#types) for narrowed
  signatures on `Application`, `Storage`, `AssetFileObject` and `Model` (and
  `FromModel` mapping `'asset'` to `AssetFileObject`).
- **objection:** Model schemas use Dito.js' own keywords instead of JSON
  Schema: `variants`, `union`, `tuple`, `keys` and `values`, functions for
  schemas that contain themselves, and `type: 'buffer'` replace `$ref`,
  `definitions`, `allOf`, `anyOf`, `oneOf`, `discriminator` objects, `const`,
  `prefixItems`, `additionalProperties`, `patternProperties`, `required` lists
  and `instanceof`, which throw on setup. See
  [Keywords](docs/upgrading-to-8.x.md#keywords).
- **objection:** Unknown keys fail with `must not contain the key "x"`, and
  `enum`s of one value with `must be "x"`.
- **objection:** `Schema` and `SchemaType` are exports of `@ditojs/schema`, and
  `description` no longer becomes a comment in migrations.
- **objection:** `static validate()` of models checks the whole model's data,
  in place of the `validate()` function of `static schema`, which throws on
  setup. See [Validation](docs/upgrading-to-8.x.md#validation).
- **objection:** `UserMixin` removes `authenticate()`, `$isLoggedIn()`,
  `$hasRole()`, `$hasOwner()`, `sessionQuery()` and `sessionScope` (use
  `roles`, `user.$is(owner)` and `find` of `createUsers()`), raises the default
  password `minLength` to 8, and throws on setup if `hash` is redefined without
  `hidden: true`. See [Users](docs/upgrading-to-8.x.md#users).
- **objection:** `TimestampedMixin` ignores `createdAt` on updates and
  patches, and the undocumented `Model.getNextVersion()` is removed.
- **objection:** Model scopes and modifiers (`static scopes`, `withScope()`,
  `applyScope()`, `ignoreScope()`, `default` scope, `QueryParameters`,
  `allowScope`, `allowParam`, and `scope` / `modify` on controllers and
  relations) are removed in favour of shapes and `find`, see
  [Queries](docs/upgrading-to-8.x.md#queries).
- **objection:** Model filters (`static filters`, `applyFilter()`,
  `allowFilter()`, `QueryFilters`) are removed; controllers declare allowed
  filters in `filters` with `defineFilter()`, `defineTextFilter()` (matching
  `%` and `_` literally) and `defineDateRangeFilter()`, and undeclared filters
  answer 400.
- **objection:** Lists accept only `filter`, `order` and `range` (whole numbers
  from 0; `limit` and `offset` are removed), answer at most 1000 rows by
  default (`maxRows` changes the limit), and `get :id` and `delete :id` read no
  query parameters.
- **objection:** Record actions (including `delete :id`) respond with 404 when
  `where` of `find` leaves out the record, and default `post` and `patch :id`
  handlers strip hidden properties (and `id` on `patch :id`) from the body.
- **objection:** `defineUploads()` enforces each asset's `maxSize` and
  `maxFiles` (default 100, responding with 413), accepts files only (other form
  fields answer 400), and removes multer options and
  `Storage#getUploadHandler()`.
- **objection:** Models validate with Zod schemas instead of Ajv, throwing
  `HttpError` (400) with Zod issue codes; `validate()` receives
  `{ data, app, adapter, options }` and may be async, app formats use Zod
  schemas in `createObjectionAdapter(app, { formats })`, unknown keywords,
  formats and types throw on setup, and `Validator`, `compileJsonSchema()`,
  `compileDitoSchema()`, `keywords`, `formats` and `types` are removed. See
  [Validation](docs/upgrading-to-8.x.md#validation).
- **objection:** `patch: true` only makes top-level properties optional; nested
  JSON objects are replaced as whole values and must include their required
  properties.
- **auth:** Locked TOTP and backup codes answer 429 with a `Retry-After` header
  instead of 400.
- **auth:** `createUsers()` takes the options of the users that
  `config.app.session` and `config.app.authentication` held: `session.model`
  replaces `session.modelClass`, `credentials: true` with a model that uses
  `CredentialMixin` replaces `authentication.credentials.modelClass`, and
  `passwordReset` and `reconfirmAfter` replace those of `authentication`, see
  [Middleware and configuration](docs/upgrading-to-8.x.md#middleware-and-configuration).
- **admin:** `api.users` is only the path of the users controller, `'users'`
  by default, under which the admin requests the actions of
  `users.defineActions()` by their names; the resources of `login`, `logout`,
  `session` and `self` are gone. The admin loads the user from `users/self` and
  authentication features from `users/capabilities` instead of
  `api.users.session` and `dito.authentication`, and `session.logout()`
  resolves to `true` on any successful request. See
  [Admin](docs/upgrading-to-8.x.md#admin).
- **admin:** Times of day in `properties` of forms have `format: 'time'`
  instead of `format: 'iso-time'`, without a zone.
- **admin:** List scopes no longer send a `scope` query parameter; scopes with
  `filter` send their filters.
- **router:** `@ditojs/router` is no longer released, as `@ditojs/server`
  routes requests with Hono.
- **schema:** The format `date-time` is `datetime`, and `format: 'password'`
  is `type: 'password'`, also in the admin's `properties`. `iso-time`, `empty`
  and `decimals: '*'` are gone, see
  [Validation](docs/upgrading-to-8.x.md#validation).
- **schema:** The formats and keywords of the admin that `@ditojs/schema` held
  are part of `@ditojs/admin` and no longer exported for apps.

### New

- **server, objection:** Mixins take `resolveId`, and model controllers pass
  their `model` to the functions of `authorize` and `resolveId` and to their
  actions.
- **server:** `@ditojs/server` provides `createHono()`, `createApi()`,
  `defineController()`, `defineAction()`, `sendFile()` and `HttpError` on Hono,
  with role and function lists in `authorize`, see
  [Controllers](docs/guide/server/controllers.md).
- **server:** Export `ErrorContext`, `HttpErrorBody` and `HttpErrorOptions`.
- **app:** `Application` emits `after:setup` after `app.setup()` and exports
  `RequestLocals` for request-scoped locals in `app.requestStorage`.
- **objection:** `defineModelController()` accepts `uploads: true` (all assets
  of the model) or an object using the same keys as the model's `assets` (data
  paths, wildcards included, with `true` or overrides of `maxSize`, `maxFiles`
  and `authorize`). `defineUploads()` remains for controllers without a model.
- **objection:** `@ditojs/objection` provides `createObjectionAdapter()`,
  `defineModelController()` and `defineUploads()`, see
  [Adapter](docs/api/server/adapter.md).
- **objection:** Plain-data shapes (`properties`, `with` including `true`,
  `where`, `orderBy`, `query`) work in `query.find()`, `Model.find()`,
  `static shapes` (named shapes, including functions),
  `defineModelController()`, `defineListAction()`, `createQuery()`,
  `fetchRecord()` and `fetchRecords()`, see
  [Shapes](docs/guide/server/queries.md#shapes).
- **objection:** Export `ModelDefinition`, `Relation`, `UserModelClass`,
  `Shape`, `ModelShapes`, `Where`, `ListOptions` and `RecordOptions`.
- **objection:** `validate()` can return a list of errors (`string` or
  `{ message, path }`) to report issues at nested paths.
- **auth, objection:** `users.defineActions()` resolves `self` to the
  logged-in user in model controllers of the users' model, and
  `users.isSelf` authorizes users for their own record there, so these
  controllers need no `resolveId` and `authorize` function of their own. See
  [Users](docs/guide/server/users.md).
- **auth:** `@ditojs/auth` provides `createUsers()` with sessions, passwords,
  passkeys, TOTP and `Session#refreshFingerprint()`, see
  [Users](docs/guide/server/users.md).
- **auth:** Export `SessionValue`, `PasskeysOptions`, `TotpOptions` and
  `PasswordResetOptions`.
- **admin:** `createAdmin()` from `@ditojs/admin/server` serves the admin as a
  Hono app (`dist` or `vite`) and returns its normalized `base` as
  `admin.base`, to mount it with `hono.route(admin.base, admin)`.
  `defineAdminViteConfig()` from `@ditojs/admin/vite` defines its Vite config
  without loading the app. In development, `createAdmin()` sets `base` on the
  Vite config itself, so only `vite build` reads the `base` of
  `defineAdminViteConfig()`.
- **schema:** `@ditojs/schema` holds the keywords of model schemas, their types
  (also the new `ValidateResult`) and `convertSchema()`, which converts them to
  Zod schemas, also outside of models, see
  [`convertSchema()`](docs/api/server/validation.md#convertschema).
  `getImpliedType()` returns the type that the keywords of a schema imply.
- **schema:** `pattern` and the pattern of `keys` take `RegExp` objects with
  their flags, also in the admin's `pattern`.
- **utils:** `hasMixin(target, mixin)` tells whether a class uses a mixin of
  `mixin()`.
- **utils:** `parseDuration()` parses durations such as `'24h'`, `'1h30m'` or
  `'2 days'` into milliseconds.

### Fixes

- **app:** Uploads that the client aborts no longer hang, file names keep only
  safe extensions in their keys, and `AssetFile` reads typed arrays other than
  `Uint8Array` correctly.
- **objection:** Text filters qualify their columns with the table of the model
  on databases other than PostgreSQL too.
- **objection:** Graph writes validate the passwords of users, which they
  stored unvalidated.
- **objection:** `order=#id` and `order=#ref` answer 400 instead of 500, and
  omitted properties stay omitted on cloned queries and with `range()`.
- **objection:** `dito db:create_migration` uses the `tableName` of related
  models and escapes string defaults.
- **objection:** Model validation reads only own stored properties instead of
  computed property getters.
- **utils:** `setValueAtDataPath()`, `getValueAtDataPath()` and
  `mergeDeeply()` ignore `__proto__`, which could change the prototype of all
  objects.

## 7.3.0 (2026-12-17)

### Behaviour changes

- **admin:** Only the response of a list's own `resource` can hold the list as
  `{ results, total }`, also as part of the whole data of its view. Lists in the
  data of forms and further lists of views have to be arrays.

### New

- **server:** `readColorProfile` in a model's or controller's `assets` reads the
  color space of the ICC profile that uploaded JPEG and PNG images embed into
  the new `profile` of their file objects, e.g. `'gray'` or `'rgb'`, see
  [File objects](docs/guide/server/storages.md#file-objects).
- **server:** `storage.readFileAttributes(file, config)` reads `width`,
  `height` and `profile` of files that are already stored, see
  [`readFileAttributes()`](docs/api/server/storage.md#readfileattributes).
- **admin:** `defineView()`, `defineForm()` and `defineField()` let editors check
  and complete the options of schemas, also in JavaScript, see
  [Defining schemas](docs/api/admin/types.md#defining-schemas).

### Fixes

- **admin:** In views that load their whole data through the resource of a
  paginated list, `computeValue()` no longer sees the list as
  `{ results, total }` before it is unwrapped.

## 7.2.0 (2026-12-16)

### Behaviour changes

- **server:** The package is written in TypeScript and ships JavaScript built
  into `dist/`, with its types still in `types/`. Imports of files in its `src/`
  folder no longer resolve; import from the package instead.
- **admin:** The types of `DitoAdmin` and its context come from the sources:
  - `DitoAdmin` is no longer generic, and its `el`, `api`, `options`,
    `context` and `app` are readonly.
  - `admin.api` and `context.api` have their defaults filled in, e.g.
    `locale` and `request` are no longer optional.
  - `AdminContext` and its `session` are classes, which can't be built as
    plain objects, e.g. as mocks.
- **admin:** The types of `@ditojs/admin` need `"moduleResolution": "bundler"`;
  with `nodenext`, type checks without `skipLibCheck` report errors in its
  declarations.
- **admin:** The types of the components, e.g. `DitoSection` and the widgets,
  come from the sources. Widgets declare a typed `change` event, so the return
  type of their `onChange` handlers is `any`.
- **admin, ui:** Refs to the components only expose their documented methods,
  e.g. `focus()` and `blur()` of `DitoInput`; their other internals are no
  longer reachable.
- **admin, ui:** `@ditojs/admin/src` and `@ditojs/ui/src` point at the
  TypeScript sources, `src/index.ts` instead of `src/index.js`.
- **utils:** The types `OrArrayOf`, `CustomPromisifyLegacy` and `CustomToAsync`
  are no longer exported.
- **utils, schema, router, build:** The packages are written in TypeScript and
  ship JavaScript built into `dist/`, with types generated from the sources.
  Imports of files in their `src/` or `types/` folders no longer resolve; import
  from the packages instead.

### New

- **server:** In development, the admin of apps that link a Dito.js checkout
  loads all its packages from their sources, without `resolve.conditions` in the
  app's Vite config.
- **admin:** `DitoPane`'s `names` accepts `null`, and the slots of
  `DitoSchemaField` and `DitoSchemaForm` are typed.
- **ui:** `@ditojs/ui` publishes its types, generated from its sources. They
  need `"moduleResolution": "bundler"`, like admin's, and
  `"skipLibCheck": true`.
- **router, build:** The packages come with TypeScript types.
- **build:** `defineViteConfig()` builds the entry `src/index` with any
  extension that Vite resolves, so packages can write it in TypeScript.

### Fixes

- **server:** Lists in the admin's Vite config, e.g. `plugins` or
  `optimizeDeps.exclude`, are added to the default ones, instead of replacing
  their first entries.
- **server:** In development, Vite pre-bundles installed Dito.js packages, so
  that the admin loads with fewer requests. Only packages linked from a checkout
  are still excluded, through `optimizeDeps.exclude`.
- **server:** `dito db:find_orphaned_files` sets up the storages before it lists their files, so it works with S3 storages instead of failing with `Cannot read properties of null (reading 'ListObjectsV2')`.
- **server:** Uploaded images and videos whose size can't be read are logged as
  such, instead of with a misleading `TypeError`.
- **admin:** Scrolling a field into view no longer moves the whole admin sideways.
- **admin:** The types of `api.users` accept a path, as in `users: 'users'`.
- **admin:** The types of the handlers in `api.resources` receive resource objects only, as the admin passes no paths to them.
- **admin:** The types of the `label` of filters accept what the `label` of fields accepts: `html`, `{ text, prefix, suffix }`, `false` and callbacks.
- **schema:** The types of `keywords` tell that their messages are functions of the setting, except the string of `_enum`, so `keywords.minItems.message(2)` needs no cast.
- **utils:** The types of `parseDataPath()` accept `null` and `undefined`, for which it returns `undefined`.
- **utils:** The types of `deindent()` accept the strings of tagged templates,
  so ``deindent`…` `` type-checks.
- **utils:** The types of `mapConcurrently()` accept thenables as input, not only promises.
- **utils:** The types of `mapSequentially()` accept any iterable as input, e.g. a `Set`, and thenables.
- **utils:** The types of `debounceAsync()` accept functions that aren't async, and the debounced function returns a promise.
- **utils:** The types of the key shorthand of `groupBy()`, `pickBy()` and `mapValues()` only accept string keys, as other keys don't work.
- **utils:** The types of `asArray()` return readonly arrays unchanged, instead of wrapping them in another array.

## 7.1.1 (2026-12-03)

### Behaviour changes

- **admin**, **ui:** The peer dependency `reka-ui` is `^2.12.0`.
  - Multiselects show "No options" and "Loading…" as a disabled option, so
    tests that find options by their role find it too.

### Fixes

- **admin:** The buttons of objects in the row of their label end at the edge of
  the frame, like the clipboards of sections, instead of inset like the ones of
  lists.
- **admin:** Collapsible objects keep the width of their content while they open
  and close, instead of animating their side padding.

## 7.1.0 (2026-11-30)

### Behaviour changes

- **server:** The peer dependency `objection` is `^4.4.5`.
- **admin:** The labels of fields inside sections, objects and list items are no longer bold, so that the labels of the items and of the fields at the root of a form stand out above them.
- **admin:** The peers require their latest versions, e.g. `vue-router`
  `^5.5.3` and the `@tiptap` packages `^3.35.1`.
- **ui:** Read-only text fields show their value as text, aligned with their label, without the box of an input. They show the outline of focused fields when focused.

### New

- **admin:** `clipboard` on tabs adds copy and paste buttons for the fields of the selected tab to the header, before the tabs, see [Clipboard](docs/api/admin/schemas.md#clipboard).

### Fixes

- **server:** Classes in module namespaces, as passed with `import * as models`, get back their names when bundlers rename them, e.g. `Admin$1` when Vite bundles the admin's config.
- **admin:** Collapsed and empty objects keep no gap below the buttons in their label row, so that collapsed objects stack evenly with buttons or without.
- **admin:** Collapsible sections and objects keep their label on top while collapsed, so that they don't move when they collapse at the top of a pane.
- **admin:** The chevrons of collapsible sections and of the toggles of all items of lists sit at the start of their labels, like those of collapsible objects, so that all labels start at the same edge.
- **admin:** Infos keep the same distance from the text of their label as its other parts, instead of twice that.
- **admin:** Selecting another tab leaves the open form of a tree item in the previous tab, so that the URL names the selected tab and later edits don't switch back to the form. Tree forms edit their items in place, so their changes are kept until the form is saved.
- **admin**, **ui:** `time` fields and `DitoTimeInput` show their
  `placeholder` again, like date fields. Empty date fields without
  `placeholder` show their parts again, like time fields. The class
  `.dito-date-picker__placeholder` is now `.dito-date-segments__placeholder`,
  for apps that style it.
- **ui:** The button of an attached menu keeps its bottom corners square while open, also in groups of round buttons such as the clipboard of the admin's header.
- **ui:** Tab moves on from time and date-time fields with an open time panel,
  instead of focusing the lists of the panel.

## 7.0.0 (2026-11-26)

### Behaviour changes

- **server:** Request logs show the path without the query string, also in the
  `req` of JSON logs, so tokens in URLs, e.g. `?token=…`, no longer reach
  the logs.
- **server:** The `order` query parameter only takes the properties of the
  model that clients see, and answers 400 for unknown, `hidden` and `computed`
  ones, as the order told the values of hidden properties, e.g. `hash`.
- **server:** With `app.proxy`, `ctx.ip` is the last `X-Forwarded-For`
  entry, which the closest proxy adds, instead of the first one, which clients
  can forge, and `ctx.ips` only holds that entry. Behind several proxies in a
  row, it is the address of the proxy before the last one.
- **server:** Files get the `url` of their storage on each read, and are stored
  without `url`, so changing a storage's `url` needs no change of the data.
  - Stored urls are ignored. Apps can remove them, but don't need to.
  - Code that reads file JSON straight from the database finds no `url` in
    rows written since.
  - Custom storages that build urls without `url` need `public: true`.
- **server:** The peer dependency `objection` is `^4.4.4`.
- **server:** Model and relation controllers and graph writes that set the
  password or change the username of an existing user answer 403 with
  `confirmationRequired` without confirmed access, like users controllers, for
  users of the logged-in user's own model, e.g. admins changing admins, not
  admins changing customers. Users controllers no longer answer 401 to users of
  other models for these writes, and `authorize` decides who may make them.
- **admin:** The components at the root of a form are set further apart than the ones inside sections, objects and list items: 12px between their rows instead of 6px. Sidebar panels and views that show a single list keep their spacing.
- **admin:** Inlined items and objects without a header place their buttons and clipboard on the line of the labels of their first row, so that their fields keep the full width. Rows without labels on top keep the buttons next to the fields.
- **admin:** The picker of `type: 'color'` is built on `reka-ui`'s `ColorArea`, `ColorSlider`, `ColorField` and `ColorSwatch`, and `vue-color` is no longer a peer dependency; `tinycolor2` is one instead. Remove `vue-color` from the app's dependencies unless the app uses it itself. The stored values keep their `colorFormat`. The picker has no hex input of its own, as the field's input is one.
- **admin:** Dialogs are built on `reka-ui`'s `Dialog`, which is a new peer dependency, and `focus-trap` no longer is one. Add `reka-ui` to the app's dependencies, and remove `focus-trap` unless the app uses it itself.
  - `role="dialog"` and `aria-modal` moved from `.dito-dialog` to its new child `.dito-dialog__content`, which replaces `.dito-dialog__focus-trap`. The dialog is labelled by a hidden title with `settings.label`, through `aria-labelledby` instead of `aria-label`.
  - With `clickToClose`, dialogs close on a mouse press on the overlay instead of on its release.
- **admin:** Infos open their popup on hover and also on a click, a tap or Enter, built on `reka-ui`'s `Popover`. Hovering leaves the focus where it is. The popup stays within the scroll area of the info, e.g. the sidebar, and wraps its text there. `tippy.js` is no longer a peer dependency; remove it unless the app uses it itself.
  - `.dito-info` is a button labelled `Info: ` and the text of its label, without `data-info`. In collapsible labels, it follows the toggle button, `.dito-label__content`, instead of sitting in it. Escape or a click outside closes the popup, `.dito-info__popup`, and links in it can be reached with the keyboard.
  - Inputs without a label still show their info in their suffix. Other fields without a label, e.g. buttons, show it after the component, in containers with `.dito-container--has-info`, as buttons can't hold its button.
  - The `.tippy-*` styles are removed, and `$z-index-tippy` is renamed to `$z-index-info`.
- **admin:** Multiselects are built on `reka-ui`'s `Combobox`, with the values of `multiple` ones in its `TagsInput`. `vue-multiselect` is no longer a peer dependency; remove it unless the app uses it itself.
  - Picking the selected option of a single select keeps it instead of clearing it. Single selects that aren't `required` show a clear button instead, unless `clearable: false`.
  - Tab no longer picks the highlighted option, and Enter without a highlighted option doesn't submit dialogs.
  - The combobox is the `<input>` itself, and single selects show the label of their option as its value instead of as text, so tests read it with `toHaveValue()`, not `toHaveText()`.
  - The `.multiselect__*` styles are removed. The markup uses `.dito-multiselect__*` classes and the `data-state` attributes of `reka-ui`.
  - Multiselects with `search` reset their search term when the list closes, and single selects show the selected label again.
  - The remove buttons of tags are no longer tab stops. The arrow keys move between the tags, and Backspace removes them.
- **admin:** `date`, `datetime` and `time` fields are built on `reka-ui`'s `DatePicker` and `TimeField`. They edit each part of the value on its own, in the order of `api.locale`, e.g. `5/14/2026`, instead of free text in the display format. The calendar opens when a part of the date is focused or clicked, or with the button next to the field, and its header picks the month and year from lists. `time` fields and the time of `datetime` fields show the lists of hours, minutes and seconds in the popup instead, as before, and picking a value there selects its part in the field.
  - `formats` still formats the display values, e.g. in lists. The fields only take the parts of the time and `hour12` from it, e.g. `{ time: { second: false } }`.
  - Empty `date` and `datetime` fields show their `placeholder`, or nothing, until focused, and then the parts in the order of the locale.
  - `time` fields no longer take `placeholder`, and the fields no longer take `name`. Of the schema's events, only `focus`, `blur`, `input` and `change` reach them. `change` fires after edits, once the focus leaves the field or the calendar closes.
  - `@internationalized/date` is a new peer dependency of `@ditojs/admin` and `@ditojs/ui`, and `reka-ui` one of `@ditojs/ui`.
- **admin:** The swatch of color fields always shows, also without a value.
- **admin:** Tabs are built on `reka-ui`'s `Tabs`. They select on mouse down, and the selected tab has `[data-state='active']` instead of `.dito-tabs__link--active`.
  - Only a real mouse press selects a tab: synthetic clicks, e.g. `click()` in the tests of apps, don't.
  - The tab list is one tab stop, which passes the focus to the selected tab. The arrow keys move between the tabs.
- **admin:** Notifications are built on `reka-ui`'s `Toast`, and `@kyvg/vue3-notification` is no longer a peer dependency. Remove it from the app's dependencies unless the app uses it itself.
  - The global `$notify()` is gone; use `context.notify()` or `admin.context.notify()`.
  - The types are modifiers, e.g. `.dito-notification--error` instead of `.dito-notification.error`, and the parts are `.dito-notification__title` and `.dito-notification__content`.
  - New notifications appear below the older ones instead of above them.
  - Notifications pause while hovered or focused, and while the window is blurred. They close on a click. Swiping is off, so their text stays selectable and pages scroll on touch.
  - Notifications are tab stops, and F8 focuses their region. The region is a polite live region, so screen readers announce them when idle.
  - The library's classes, like `.vue-notification-wrapper`, are gone.
- **admin:** Tree lists whose items have forms always show the form pane, at
  least three rows high, also while no item is edited or the tree is empty, so
  the tree keeps its width and its buttons stay next to their labels.
- **admin:** The peer dependency `tiptap-footnotes` is `^4.0.1`, and the
  other peers require their latest versions, e.g. `vue` `^3.5.46` and the
  `@tiptap` packages `^3.35.0`.
- **ui:** The SCSS variable `$popup-margin` is removed. Popups get their gap from `reka-ui`'s `sideOffset`.
- **ui:** `DitoMenuButton` is built on `reka-ui`'s `DropdownMenu`. Its menu opens as a panel next to the button, placed with `side` and `align` instead of `placement`. `floating` and `offset` are removed. `cover` is off by default and opens the menu over the button, and `attached` joins the menu to its button, as `cover: false` did, see [`DitoMenuButton`](docs/api/ui.md#ditomenubutton).
  - Long menus stay in the closest container that scrolls, and scroll in `.dito-menu-button__menu`.
  - ArrowUp no longer opens the menu, Tab leaves it, and it stays open when the window loses focus. The items are no longer in a `ul` of `li`s, nor buttons.
  - `.dito-menu-button` is on the button itself. Its classes `.dito-menu-button--open`, `--floating` and `--offset` are removed: style the open button with `[data-state='open']`. `.dito-menu-button__item--disabled` is replaced by `[data-disabled]`.
- **ui:** The unused transitions `dito-zoom` and `dito-slide` are removed. The animation `dito-slide-enter` stays.
- **ui:** `DitoTrigger` and the helpers `combineEvents()`, `getKey()` and `getKeyNavigation()` are removed. Use `reka-ui`'s `Popover` or `DropdownMenu` instead.
- **ui:** `DitoPagination` is built on `reka-ui`'s `Pagination`. The current page's button has `[data-selected]` instead of `.dito-button--active`.
  - Near the first and last page, five page buttons show in a row.
  - `.dito-button--prev`, `--next`, `--ellipsis-prev` and `--ellipsis-next` are removed. The previous and next page buttons have `.dito-pagination__prev` and `.dito-pagination__next`, and both ellipses are `button.dito-pagination__ellipsis`, the one before the current page with `--back`.
- **ui:** `DitoDatePicker` is rebuilt on `reka-ui`'s `DatePicker`, with dates of `@internationalized/date` as values and the props of `reka-ui`, see [`DitoDatePicker`](docs/api/ui.md#ditodatepicker). `DitoTimeInput` replaces `DitoTimePicker`, with a wrapper element around its `.dito-input`, as `DitoDatePicker` has. `DitoTimePanel` takes these values and a `granularity`, no longer has `handleKey()`, and emits `select` with the name of the picked part, not on Enter. `DitoCalendar`, `DitoDateTimePicker` and the helpers `describeDate()`, `alterDate()`, `stepDate()`, `parseDate()`, `getDatePartAtPosition()`, `getSelection()` and `setSelection()` are removed. The new helpers `getScrollContainer()` and `hasErrors()` find the container that scrolls an element and read `aria-invalid`.
- **ui:** Menus and select lists open at once, while calendars and color pickers animate.
- **ui:** The animations `dito-slide-enter` and `dito-slide-leave` no longer set a `transform-origin`, so they scale from the centre unless the element sets one, e.g. `transform-origin: top`.
- **ui:** `DitoSwitch` is built on `reka-ui`'s `Switch`, a button with `role="switch"` instead of a checkbox:
  - It no longer emits `change`; listen to `update:modelValue` instead.
  - Enter toggles it as well as Space, so dialogs don't submit on Enter from a switch.
  - Without `modelValue`, or with `undefined`, it keeps its own state.
  - Its state is `[data-state='checked']` and `[data-disabled]` on `.dito-switch__control`, instead of `.dito-switch--checked` and `.dito-switch--disabled`.
  - `.dito-switch__pane` and its `input` are replaced by the `button.dito-switch__control`, and `.dito-switch__button` is now `.dito-switch__thumb`.

### New

- **server:** `maxSize` in the asset settings of models, e.g.
  `{ storage: 'covers', maxSize: '10MB' }`, limits the size of files that
  writes import from `allowedImports` URLs or copy from other storages.
- **server:**
  [`app.findOrphanedFiles()`](docs/api/server/application.md#findorphanedfiles)
  and `db:find_orphaned_files` list the files of storages that have no asset
  record and no reference, older than a day, and remove them with
  `remove: true` or `--remove`. Storages list their files with the time of
  their last change through
  [`storage.listFiles()`](docs/api/server/storage.md#listfiles).
- **server:** Storages have a `public` option. Storages with `url` are public
  by default, and `public: false` keeps their files without `url`. See
  [Storages](docs/guide/server/storages.md#storages).
- **admin:** Dragging over the days of the calendar of `date` and `datetime` fields moves the selection along, instead of selecting their text, and releasing picks the day.
- **admin:** `context.reveal(dataPath, { focus })` reveals and focuses the
  field that edits a value, like validation errors do: it opens collapsed
  sections and items, tabs and routed forms on the way.
- **admin:** Elements with a `data-tooltip` attribute in `html` show its text in a tooltip when hovered or focused, e.g. in the results of `render()`, see [Text and HTML](docs/api/admin/schemas.md#text-and-html).
- **ui:** `usePopupPlacement()` returns the props that place a reka-ui popup next to its trigger, as `DitoMenuButton` and `DitoDatePicker` do: fixed, inside the closest container that scrolls. See [Vue](docs/api/ui.md#usepopupplacement).
- **ui:** The placeholder `%popup` gives popups, menus and lists their `z-index`, as used by `DitoMenuButton`, `DitoDatePicker` and the color and multiselect types, and `%popup--animated` adds the panel and enter animation of larger popups. See [Placeholders](docs/api/ui.md#placeholders).
- **utils:** `parseFileSize()` and `formatFileSize()` read and format file
  sizes with units, e.g. `'10MB'`.

### Fixes

- **server:** Loading the admin's Vite config no longer fails when its `root` doesn't exist, e.g. in tools that load it from other directories.
- **server:** Sessions that end while a parallel request still runs, e.g.
  through a logout, stay ended, instead of being written back by the other
  request. Session cookies with ids that have no stored session start a new
  session with a new id.
- **server:** Logins that fail after the user is logged in, e.g. in an
  `after:login` hook, log the user out again, instead of answering
  `authenticated: false` while the session stays logged in.
- **server:** `app.start()` rejects when the server can't listen, e.g. on a
  port that is taken, instead of never settling. When the start fails, it
  emits `after:stop`, so the services that started stop again.
- **server:** `'post password-reset'` sends at most one email per user and
  minute. Further requests within the minute answer the same, but send nothing.
- **server:** `readDimensions` stops reading after the first 8 MB of an upload
  without dimensions, instead of buffering and parsing the whole file. The
  upload is stored without dimensions.
- **server:** Repeated `filter` query parameters of one name, as in
  `?filter=minPages:400&filter=minPages:600`, all apply, instead of only the
  last one.
- **server:** Imports of files from `allowedImports` URLs no longer follow
  redirects, which could leave the allowed sources, reject error responses
  instead of storing them as the file, and give up after 30 seconds.
- **server:** The admin's views are authorized also when their path is
  requested in another case or encoded, which case-insensitive file systems,
  e.g. of macOS and Windows, served without `authorize`, and builds put the
  views into their own chunk also for symlinked roots and on Windows.
- **admin:** Inlined objects with a label show all their buttons in the row of their label: their clipboard, which also pastes into empty objects, and their create and remove buttons. Collapsible ones toggle on that label, instead of repeating it with a chevron inside their frame. Their frame isn't drawn while it's collapsed or empty. Empty objects without a label show their clipboard and create button in their frame.
- **admin:** File sizes, e.g. `maxSize` of uploads, ignore spaces around them
  and take one decimal mark, a dot or a comma: thousands separators, as in
  `'1,000,000'`, throw instead of giving a wrong size.
- **admin:** The buttons of forms show their words, e.g. 'Add' instead of a
  '+' icon in the forms of new nested items.
- **admin:** Tree items show the suffixes of their labels, e.g. a badge from
  `itemLabel` returning `{ text, suffix }`, which collapsed to no width.
- **admin:** The types of tree `children` give their callbacks the items of
  the array that `name` picks, instead of the items of the parent.
- **admin:** Options loaders that throw values other than errors, or errors
  without a message, show "Unable to load the options." on their field
  instead of the value.
- **admin:** When the views fail to load after a login, e.g. for users without
  access to the admin, a notification says so before the login dialog
  returns, instead of showing the dialog again without a reason.
- **admin:** Sub-menus that pop out of the navigation on hover are as wide as their longest label, instead of cutting labels off at the width of their item.
- **admin:** The clipboard of inlined objects and list items no longer makes a row of its own inside them: labelled object fields show it in the row of their label, as lists do, the others next to their edit buttons.
- **admin:** 400 responses without a body, e.g. from a proxy, are notified like
  other request errors, instead of throwing a `TypeError` that hid them.
- **admin:** Multiselects with more than 200 options and no groups open at once, rendering only the options in view, with reka-ui's `ComboboxVirtualizer`.
- **admin:** Enter submits dialogs only from text-like inputs, as in browsers, and no longer from checkboxes, radios and other inputs.
- **admin:** `clearable` fields only show their clear button when there is something to clear, and no longer for an empty list of values, e.g. of `multiple` multiselects.
- **admin:** Errors of fields in the forms of tree items select the tab of the tree whose form displays them, also when the form of the item was still open while another tab was selected.
- **admin:** The filters of list scopes replace the panel's filters of the same name, instead of applying together with them since the server applies every repeated filter.

### Internal

- **admin:** Sidebars recognize open popups by their ARIA roles instead of reka-ui's undocumented `data-dismissable-layer` attribute, when deciding whether Escape closes them.
- **ui:** The date and time fields mark their empty and entered parts with classes of their own, instead of reading reka-ui's undocumented attributes, and focus their first part through template refs.

## 6.9.0 (2026-11-17)

### Behaviour changes

- **server:** S3 storages give files a `url` only if they set `url`, as before 6.0.0, so files of private buckets have no URL that can't be opened. The admin downloads them from the upload schema's [`downloadUrl`](docs/api/admin/schemas.md#upload). Give public S3 storages without `url` the URL of their bucket, e.g. `url: 'https://bookshop-covers.s3.eu-central-1.amazonaws.com/'`. Files stored since 6.0.0 in private buckets keep their URL in the database: remove `url` from their JSON.
- **admin:** Requests to the API no longer fetch the session before they are sent, so endpoints that need no login work without one. When a request answers 401 and the session expired, the admin asks to log in and sends the request again, see [`api.users`](docs/api/admin/admin.md#users).

### Fixes

- **admin:** The callbacks of a list's filter fields, e.g. `multiple`, receive `api`, `user` and `request()` in their context also while the filters panel reads the filter values of the query.

## 6.8.0 (2026-11-12)

### Behaviour changes

- **server, admin:** Forms of controllers with `delta = true` save their delta also without `graph`, with the relations that changed whole, like other values. Give `patch` actions whose handlers read the whole record `delta: false`, see [Deltas](docs/guide/server/controllers.md#deltas).
- **admin:** Forms of records with a version check it on edits and when the window gets the focus, at most every 30 seconds. If it changed, forms without edits load the latest record, and forms with edits offer to, see [Stale saves](docs/guide/server/controllers.md#stale-saves).

### New

- **server:** A `!` before a filter's name negates it, in the `filter` query parameter (`filter=!genre:"poetry"`), in `applyFilter('!genre', 'poetry')` and in the `filter` of list scopes, see [Filters](docs/guide/server/queries.md#filters).
- **server:** The built-in `equals` filter type compares a property with one value, or with any of a list of values: `genre: { filter: 'equals' }`, applied as `filter=genre:"poetry"` or `filter=genre:["poetry","drama"]`. Like `text`, it takes `properties`.
- **server:** Controllers of models with a version route `GET :id/record-version`, authorized like `get`. It answers with status 204 and the version in the `Dito-Record-Version` header.
- **admin:** A list scope's `filter` can be a callback of the list's context that returns the filters, e.g. `mine: { label: 'Mine', filter: ({ user }) => ({ author: user.id }) }`, see [Scopes and filters](docs/guide/admin/lists.md#scopes-and-filters).
- **admin:** List scopes can set filters instead of a model scope: `published: { label: 'Published', filter: { published: true } }` sends `filter=published:true` and no `scope`. `order` sets the order of a scope's list. Scopes without them work as before, see [Scopes and filters](docs/guide/admin/lists.md#scopes-and-filters).
- **admin:** `context.sourceQuery` holds the query that the server reads, with the filters of the scope.

## 6.7.0 (2026-11-11)

### New

- **server, admin:** Forms of graph controllers with `delta = true`, whose
  model has a version, save only their delta against the loaded record, so
  hooks and handlers of member patches receive only the values and rows that
  changed. Give `patch` actions whose handlers read the whole record
  `delta: false`, see [Deltas](docs/guide/server/controllers.md#deltas).
- **server:** CORS exposes the `Dito-Record-Graph` header, in addition to the
  app's `exposeHeaders`.
- **server, admin:** Models mark the property that holds their version with
  `version: true`. Member actions send it in the `Dito-Record-Version` header,
  forms send it back, and saves of records that changed since they were loaded
  fail with status 412, see
  [Stale saves](docs/guide/server/controllers.md#stale-saves).
- **server:** CORS exposes the `Dito-Record-Version` header, in addition to the
  app's `exposeHeaders`, and allows it if the app lists `allowHeaders`.

## 6.6.1 (2026-11-05)

### Fixes

- **admin:** The link dialog of `markup` fields accepts paths within the site, like `/about`, `?page=2` or `#top`, and keeps them as they are instead of prefixing them with `https://`.
- **ui:** The popups of `DitoTrigger`, e.g. of date pickers and menus, are `position: fixed`, so panels that scroll, such as the filters in the sidebar, don't clip them anymore. They follow their trigger when the page or a panel scrolls.

## 6.6.0 (2026-10-30)

### Deprecations

- **server:** `hooks` instance fields of controllers are deprecated in favour of `static hooks`. They keep working and log a deprecation warning.

### New

- **server:** Controllers take `static hooks`, which run once per class that declares them, base classes first. See [Hooks](docs/api/server/controllers.md#hooks).

## 6.5.0 (2026-10-28)

### Behaviour changes

- **admin:** Pasting a list replaces its items with the pasted ones instead of appending them, like pasting an item replaces its content. The `creatable` setting of the list's forms doesn't limit the pasted items anymore, and items of forms that the list lacks are left out as before.

### Fixes

- **admin:** `context.getValueAt()` finds the parent items of the items that lists load in callbacks that deserializing them calls, e.g. `options` of selects.
- **admin:** Fields whose empty value isn't `null`, e.g. lists, keep `null` with `default: null`, instead of replacing it with their empty value.

## 6.4.0 (2026-10-26)

### Behaviour changes

- **admin:** `DitoClipboard` takes the `name` that it marks and matches copies with instead of a `schema`.
- **admin:** Copies and downloads are marked with `$name` instead of `$schema`. Copies and downloaded files of earlier versions, and data without a mark, no longer paste.

### New

- **admin:** `clipboard.name` names the copies of a form, of a list, or of the items of a list or object, so that lists of different names can paste their items and whole lists into each other. See [Clipboard](docs/api/admin/schemas.md#clipboard) for the order of the names.

### Fixes

- **admin:** Pasting without access to the system clipboard, e.g. when the browser denies it, pastes the copied data as the system clipboard holds it: values that `clipboard.copy()` sets to `undefined` are left out, so the form keeps its own values of these fields, as when pasting from the system clipboard.
- **admin:** Copies of list items that reference a record through a field of their `idKey` with `options` hold the label of that record in `$label`, which pasting resolves to its id again, instead of losing the reference.
- **admin:** Copies of items whose form has no `name` are marked with the name of their list, and only paste into items of the same list or of lists of the same name. They used to paste into all forms without a name. Downloads of forms without a label are named after their list instead of `data`.
- **admin:** Pasting a form into itself no longer marks it edited when its lists hold items with computed values of their own, e.g. lists that `computeValue()` converts from stored objects. The computed values of such items are written at once, together with the values that hold them.
- **admin:** Pasting into a form replaces its data like loaded data, but keeps the values of its fields that the pasted data lacks, e.g. hidden fields that `clipboard.copy()` leaves out. Values that `computeValue()` derives are derived from the pasted data, e.g. lists that `serializeValue()` stores in other keys of the item, and the form is only edited if the data that it saves changes.
- **admin:** Long lists size the steps in which they render and expand their items by the fields of the items, so that lists of collapsed or short items render at once, and items with many fields no longer block the page in the first step.

## 6.3.0 (2026-10-26)

### New

- **server:** `useApp()` returns the application of the process, for code that isn't part of a model, controller or service, like plain functions that send emails. See [Accessing the application](docs/guide/server/application.md#accessing-the-application).

### Fixes

- **admin:** Forms with many fields open faster, as containers without panels render only once when they mount.
- **admin:** "Expand All" on lists with `collapsible: 'all'` opens the items over several frames, so that long lists no longer block the page while they expand.
- **admin:** Forms with many fields open faster, as they render affixes, errors and labels only when they have content.
- **admin:** Forms open faster, as their components start out with their labels aligned the way they most likely are, instead of rendering again once the form is measured.
- **admin:** Lists inside the items of other lists render all their items at once, as the outer list already renders its items over several frames, so long nested lists open faster.
- **admin:** Forms update faster, as containers without slot content pass stable slots to their types, so their renders don't update the types and the items of lists.
- **admin:** Tree lists in dialogs no longer log an error when they render, as dialogs have no route context.
- **ui:** `DitoInput` sets no `size` without one, which threw and was caught once per input, so forms with many inputs open faster.

## 6.2.1 (2026-10-26)

### Fixes

- **server:** Graph writes check each model that the graph repeats only once for graph control properties, which makes large fetched graphs faster to save, and no longer overflows the stack for graphs that refer back to themselves.
- **server:** Requires `objection` ^4.4.1, which resolves the settings of strict graphs once per relation path, so large graphs save faster.
- **admin, types:** `showDialog()` accepts dialogs without `buttons` in its types.
- **admin:** Forms and sources whose resource function reads its `parent` set up again: the admin checks whether they declare a `resource` instead of calling the function without its context. A declared resource function that returns `null` thus also counts as a resource of its own.

## 6.2.0 (2026-10-25)

### Behaviour changes

- **server:** The `*DitoGraph*()` methods are renamed to `insertGraph()`, `upsertGraph()`, `patchGraph()` and `updateGraph()` and their variants, without aliases: `insertGraph()` and `upsertGraph()` carry dito's defaults, so related models with ids are related, also in seeds of your own, which need `{ relations: { '*': { added: 'insert' } } }` to insert them.
- **server:** The graph methods write all graphs in Objection.js' strict mode, which needs `objection` ^4.4.0, in a transaction of their own: related models with ids that don't exist, keys that contradict their relation and copies of a model with different values throw, and updates patch the `extra` properties of references instead of failing validation. Hooks that run queries need `context.transaction`. Their options and the `graphOptions` of relations take strict settings like `{ relations: { chapters: { removed: 'preserve' } } }`, and the old options like `relate` or `noDelete` throw, see the [upgrade guide](docs/upgrading-to-6.x.md#62).
- **admin:** Inlined forms, e.g. of list items, objects and nested sections, remember their selected tab while their route is shown, also when their content closes and opens again.
- **admin:** Opening a nested form, also on reload, selects the tabs and opens the sections on the way to its list, which shows it once the form closes.

### Fixes

- **server:** `releaseUnusedAssets()` measures `deleteUnusedAfter` and `deleteUnsavedAfter` correctly in the hour that repeats when clocks go back. Before, servers in timezones with daylight saving time released assets an hour late then.
- **server:** The static `relatedQuery()` is typed with the related model's query builder.
- **admin:** Large lists open faster:
  - Items of lists and objects that declare their `fields` without a `form`, or that pass on their `clipboard`, no longer render again with each render of their list.
  - Adding an item to a list no longer renders the fields of the other items again.
  - The styles of inputs with affixes and of draggable lists no longer slow down the browser on pages with many inputs.
- **admin:** Long lists show their first items right away, and render the others over the next frames.
- **ui:** Opening collapsible sections no longer grows them a few pixels too far before they settle, which happened since 6.1.0 when their fields align vertical labels.

### Internal

- **admin:** The buttons that `DitoButtons` receives through its slot, e.g. the edit buttons of list items, render without a `.dito-buttons__container` wrapper; the buttons of `buttons` schemas keep it. `DitoCreateButton` renders its button without the `div.dito-create-button` wrapper, with the class `dito-create-button` on the button itself. Check app styles that target these wrappers.

## 6.1.0 (2026-10-25)

See [Upgrading to 6.1](docs/upgrading-to-6.x.md#61) for what apps need to
change.

### Behaviour changes

- **server:** S3 storages use [aws-lite](https://aws-lite.org) instead of the AWS SDK and `multer-s3`:
  - Install `@aws-lite/client` and `@aws-lite/s3` instead of `@aws-sdk/client-s3` and `@aws-sdk/lib-storage`.
  - `s3` needs `region` and `credentials`, which no longer come from environment variables or `~/.aws`, see [S3StorageConfig](docs/api/server/storage.md#s3storageconfig).
  - Object options like `acl` or `cacheControl` take strings only, and apply to imported files too.
  - Without `url`, files get the URL of the bucket. The `MulterS3File` type is removed.
- **server:** `UserMixin` rejects `hash` in all untrusted input, not only in `UsersController`.
- **server:** Asset signatures cover the files' metadata, so admin pages that were open during the update need a reload before saving files.
- **server:** `ctx.transaction` no longer emits `'commit'` and `'rollback'`.
- **server:** `ctx.logIn()` and `ctx.logOut()` are removed: use `ctx.login()` and `ctx.logout()`.
- **admin:** Empty values and defaults, see [Empty values](docs/api/admin/schemas.md#empty-values):
  - A `null` written while editing stays until saving, e.g. when clearing a number to type another one. Saving and copying replace it with the `default`, or the empty value of the type, in values that aren't `nullable`.
  - The clear button of fields with `nullable: false` sets their `default`.
  - Custom types declare their data type with `getProperty()`. `treatsNullAsMissing` is removed.
- **admin:** `required` arrays need one item everywhere, also in written properties and custom types. `minItems: 0` accepts none, see [Types and limits of fields](docs/guide/admin/validation.md#types-and-limits-of-fields).
- **admin:** Several fields of the same value take each rule and option, e.g. `minLength` or `trim`, from the first field that sets it, and validate the value once.
- **admin:** Trees take `details` instead of `properties`, with the type `Details`.
- **admin:** Removed: `DitoFormEmbedded` (use `DitoForm`) and `context.nested`.
- **admin:** Renamed classes: `dito-root--overlay-sidebar` and `--sliding-sidebar` are on `.dito-page` as `dito-page--…`, `dito-tree-item--dragging` is `dito-draggable--dragging`, and `.dito-properties` of trees is `.dito-tree-item__details`.
- **admin:** The login dialog shows icons in its fields, and its Forgot? button moves into the password field.
- **admin:** "is required" shows before the other messages of a value.
- **ui:** The Sass placeholders are BEM modifiers, e.g. `%field--has-errors` or `%icon--clear`.
- **ui:** `DitoInput` spaces its prefix and suffix by its padding.
- **router:** Routes with several params in one segment, e.g. `/a/:x-:y`, throw when added.
- **router:** `getAllowedMethods(path)` adds the `prefix` itself, as `find()` does.

### New

- **admin:** Input affixes can be buttons, and affixes with `hover: true` only show while hovering, as the clear button does now.
- **admin:** `getProperty()` of custom types, e.g. `getProperty: () => ({ type: 'number' })`.
- **ui:** A `lock` icon.

### Fixes

- **server:**
  - `$ref`s in `anyOf` and `oneOf` reject unknown properties again, as in 3.5.
  - Files stored in a transaction that rolls back are removed again, in all transactions.
  - Clients can't overwrite stored files by sending asset files back with `data`.
  - S3 storages give imported and copied files a URL.
- **admin, forms:**
  - Removing an item whose form has unsaved changes closes the form, instead of keeping it on the removed item.
  - The validation notification lists the errors of hidden fields.
  - Enter submits dialogs only once.
  - Forms of `useDitoForm()` that fail to set up log the error instead of loading.
  - Panels with an object as `data` no longer write into the schema.
  - `notify()` no longer breaks lists in `html` paragraphs apart.
- **admin, fields:**
  - Options that are `0`, `false` or `''` are selected like other options.
  - Values without an option show as unavailable for all kinds of options.
  - A failed upload keeps the file that was there before.
  - `nullable` and `trim` callbacks of text fields are respected.
  - Empty strings that are options stay `''`.
  - `DitoSelectField` and `DitoRadioField` throw for arrays, pointing to the fields that support them.
  - A named `DitoCustomField` emits `change` on blur, and its content fills the field.
- **admin, resources:**
  - Resource functions receive the `method` of the request and return their own `method` and `query`.
  - Buttons whose resource function reads its `parent` submit again.
- **admin, trees:** Items without children can show their `details`, and `details` respect their `if`.
- **admin, layout:**
  - Pages are wide only for `wide` forms again.
  - The menu shows no empty items.
  - Back from an object without data no longer loops.
  - Large sections and lists open fast again.
- **admin, types:** Resources without `type` and all standard `autocomplete` values type-check.
- **ui:**
  - Collapsible sections open smoothly again.
  - `aria-invalid="false"` shows no error.
- **schema:** `decimals` accepts numbers in exponent form, e.g. `1e-7`.
- **utils:** `equals()` handles objects without prototype, and `html([])` returns an empty value.

### Internal

- **admin, schema:** The packages no longer publish their tests.

## 6.0.0 (2026-10-23)

See [Upgrading to 6.x](docs/upgrading-to-6.x.md) for what apps need to change.

### Behaviour changes

- **server:** Patches check the values of `required` properties that they send, rejecting empty strings with 'is required'.
- **server:** `UserMixin` rejects empty passwords with a validation error, instead of setting the hash of `''`.
- **server:** Values outside `range` are reported as `range` errors, "must be between 1 and 5", instead of `minimum` or `maximum` errors.
- **server:** Removed, see [Server](docs/upgrading-to-6.x.md#server):
  - `app.compileValidator()`: use `app.compileJsonSchema()`.
  - Hook keys that name actions by their keys, e.g. `'before:member:get tech-doc-:format'`, no longer match: use their identifiers, e.g. `'before:member:get-tech-doc-format'`.
  - The types `HTTPMethod`, `SelectModelProperties`, `SelectModelKeys`, `ExtractModelProperties` and `SelectModelPropertyKeys`: use `HttpMethod`, `SerializedModel` and `keyof SerializedModel`.
- **admin:** Removed schema options, see [Schemas](docs/upgrading-to-6.x.md#schemas):
  - `components` of schemas, filters and `showDialog()`: use `fields`, and `field` instead of `component` in views.
  - `min` and `max`: use `minimum` and `maximum`.
  - `rules`: use the limits of fields, their types and `validate()`.
  - `events: {}`: use the `on…` handlers, e.g. `onChange()`.
  - `type: 'computed'`, `'data'` and `'hidden'`: use `type: 'value'`.
- **admin:** `format` of `color` fields is renamed to `colorFormat`, and of `date`, `datetime` and `time` fields to `formats`. The old keys are ignored. `format`, `parse`, `compute` and `process` only throw as 3.x value hooks when they're callbacks.
- **admin:** HTML, see [HTML](docs/upgrading-to-6.x.md#html):
  - Strings returned by `render()` of columns, lists, objects and uploads, and the messages of `confirm()`, `prompt()` and `alert()`, show as escaped text: create HTML with `html` of `@ditojs/utils`.
  - `{ html }` objects, `type: 'html'` affixes and the `html` option of `notify()` are removed: use the `html` template.
- **admin:** `DitoField` is removed: use `DitoSchemaField`. `login.additionalComponents` is removed: use `login.additionalFields`.
- **admin:** The deprecated TypeScript type aliases are removed, see [TypeScript types](docs/upgrading-to-6.x.md#typescript-types).
- **admin:** Hidden fields, see [Behaviour changes](docs/upgrading-to-6.x.md#behaviour-changes):
  - Values of hidden fields (`if` false, or in hidden sections, tabs or panels) aren't saved or copied.
  - Of several fields of the same value, only shown ones run `serializeValue()` and display the value in item labels and table cells. Hidden fields still set their defaults.
  - A nested section whose fields are all hidden counts as hidden, together with its own value.
  - An `if` that throws is logged and its field treated as shown, instead of stopping validation.
- **admin:** Item labels and table cells only display the values of the item itself, not of its nested sections.
- **admin:** Validation and errors:
  - Fields validate on blur with the checks of all fields of the same value, as submits do.
  - Collapsed schemas render their content hidden while it holds errors, and reveal the errors.
  - The Validation Errors notification lists all errors that no mounted component displays, e.g. of nested forms that aren't open.
  - Options given as an array no longer reject values that aren't among them: the server's `enum` decides.
  - The labels of `required` fields are marked with `*`.
- **admin:** Data and defaults:
  - `object` fields with `nullable: false` start as an object with the defaults of their form instead of `null`.
  - Copies hold only values that have a field, and drop the ids in nested sections, so pasting creates new records.
  - Emptied text fields save their empty value, `null`, or `''` with `nullable: false`, instead of their `default`.
  - Uploads with `multiple` call `downloadUrl()` and `thumbnailUrl()` with the context of each file, as `value` and `valueIndex`.
- **admin:** Routes, see [Routes of forms](docs/api/admin/schemas.md#routes-of-forms) and [Tabs](docs/api/admin/schemas.md#tabs):
  - The URLs of routed forms contain the names of their tabs, sections and panels, e.g. `/admin/books/1/pricing/editions/0`.
  - The selected tab is a segment of the URL path instead of the hash, e.g. `/admin/books/1/pricing`.
  - Forms open through the sources that render them, also in collapsed sections, tabs and panels. Paths that no source claims lead back to the form or page.
  - The forms of items of items open once their parent item exists.
  - Views keep their components mounted, hidden, while an item's form is open, and route the forms of inlined lists and trees.
  - Hidden sources load their data once shown, lists take their query back into the URL when forms close, and reload only if a form saved an item.
- **ui:** Calendar states are modifiers: `dito-calendar-item-today`, `-active`, `-current` and `-gray` become `dito-calendar__item--today`, `--active`, `--current` and `--gray`.
- **ui:** Fields show errors and disabled state by `--has-errors` and `--disabled` modifiers of their own block instead of `.dito-container--…` classes. Custom blocks that extend `%field` or `%input` need to set them, see [UI](docs/upgrading-to-6.x.md#ui).
- **schema:** `keywords._enum` and `keywords.multipleOf` lose `validate()`, and the `empty` format loses `validatesEmptyValues`.

### New

- **server:** The `decimals` keyword limits the decimal places of numbers, as in the admin, e.g. `decimals: 2`.
- **admin:** Labels, item labels, info, affixes, `render()` results, dialog messages and `notify()` paragraphs take `html` values, see [Text and HTML](docs/api/admin/schemas.md#text-and-html).
- **admin:** Forms with properties and widgets, see [the guide](docs/guide/admin/widgets.md) and [Widgets](docs/api/admin/widgets.md):
  - Forms of `useDitoForm()` can describe their data with `properties` in the format of the server's model properties, plus the admin's keywords such as `if`, `computed` or `validate()`.
  - Widgets lay them out in `DitoSchemaForm`, one per field type, e.g. `DitoTextField` or `DitoSelectField`, with the display options of the type as props.
  - `DitoSection`, `DitoListField`, `DitoObjectField` and `DitoTreeListField` with `DitoTreeLevel` lay out sections, lists, objects and trees.
  - `DitoCustomField` edits a property with the content of its slot, e.g. `v-model="field.value"`.
  - Nested forms in schema views can use `properties` instead of `fields`, see [Nested forms in schema views](docs/guide/admin/widgets.md#nested-forms-in-schema-views).
  - Written properties support times with `{ type: 'string', format: 'iso-time' }`.
- **utils:** The `html` tagged template creates HTML that the admin renders, escaping the values it includes. `isHtml()` recognizes it and `asHtml()` converts values, see [HTML](docs/api/utils.md#html).

### Fixes

- **admin, fields:**
  - Options fields with `nullable: false` no longer fail on their empty value.
  - `context.getErrors()` lists the errors of a value once, also when several fields edit it.
  - Nested forms take their component paths and field ids from their route, also on reload.
- **admin, forms:**
  - Forms of `useDitoForm()` that create an item no longer fail with "Maximum call stack size exceeded" when items are added to their lists.
  - The form of `useDitoForm()` in a page fills the view and keeps its buttons at its bottom.
  - `DitoSchemaForm` outside of pages, e.g. in dialogs, pads its content like forms in views.
  - Buttons that are all hidden take no space.

### Internal

- **admin:** `RouteTree` only holds menus and views, and setup names components, tabs and panels by their keys.

## 5.4.1 (2026-10-21)

### Fixes

- **schema:** `@ditojs/schema` 5.4.0 was published with an unresolved dependency on `@ditojs/utils` (`workspace:^`), so `@ditojs/schema` and `@ditojs/admin` 5.4.0 couldn't be installed.

## 5.4.0 (2026-10-21)

See [Upgrading to 5.4](docs/upgrading-to-5.x.md#54) for what apps need to
change.

### Behaviour changes

- **server:** Validation errors carry the messages of `@ditojs/schema` that the admin shows, instead of Ajv's, e.g. "must be 5 or more" instead of "must be >= 5". Their `keyword` and `params` stay the same: clients that match message texts need to match those instead.
- **admin:** Several fields of the same value, e.g. in two tabs, take each aspect, e.g. `default` or `serializeValue()`, from the first field in form order that defines it. All of them validate the value, and items are sent with the values of all their forms.
- **admin:** Validation follows the server, with the definitions of `@ditojs/schema`:
  - `maxLength` is validated, counted in characters, not only set as the `maxlength` of inputs: saving fails where code wrote longer values.
  - `required` accepts empty arrays, except on types whose empty value is an array, e.g. lists, `checkboxes`, multiselects and uploads with `multiple`.
  - `minimum`, `maximum` and `range` only apply to numbers.
  - `url` fields require a scheme: `example.com` fails, `https://example.com` passes.
  - `date`, `datetime` and `time` fields reject invalid dates, e.g. `new Date('soon')` or `'14:30'`, with "must be a valid date".
  - `select`, `multiselect`, `radio` and `checkboxes` with options given as an array reject values missing from them, with "must be one of the options". Options from callbacks or `dataPath`, and multiselects with `taggable` or `search`, still accept them.
  - `integer` says "must be a whole number", and `decimals` e.g. "must be a number with at most 2 decimal places".
- **admin:** Empty values: `markup` stores an empty editor as `null` instead of e.g. `<p></p>`, `code` sends `null` instead of `''` when emptied, and `upload` with `multiple` holds `[]` instead of `null` while it has no value.

### Deprecations

- **server:** `app.compileValidator()` is deprecated in favour of `app.compileJsonSchema()`.
- **admin:** The `rules` of fields are deprecated: use field keys for limits, e.g. `minimum` or `maxLength`, the type for type checks, and `validate()` for the rest, see [Types and limits of fields](docs/guide/admin/validation.md#types-and-limits-of-fields).
- **admin:** `min` and `max` of number types are deprecated aliases of `minimum` and `maximum`. Custom types return `minimum` and `maximum` from `getValidations()`.

### New

- **server:** `app.compileDitoSchema()` compiles schemas in the format of model properties, and `app.compileJsonSchema()` plain JSON schemas, see [Validation](docs/api/server/application.md#validation).
- **admin:** `context.getErrors(match?)` returns the errors of the data by data path, e.g. for the markup of `useDitoForm()` pages.
- **admin:** Fields take `minLength`, `pattern`, `minItems` and `maxItems`, and number types `minimum` and `maximum`, as the server's model properties do.
- **admin:** `nullable: false` on string fields and `checkbox` stores no value as `''` or `false` instead of `null`.
- **schema:** New package `@ditojs/schema` with the formats and keywords that the server and the admin share.

### Fixes

- **admin, forms:**
  - Leaving a form with unsaved changes asks "Do you want to discard them?" instead of "Do you really want to cancel?".
  - Edits of fields in the panels of lists and other sources mark the form as unsaved.
  - Values merged into the data, e.g. with `context.mergeItem()`, replace the errors of fields in panels too.
- **admin, fields:** Clear buttons don't show for `''`.

## 5.3.0 (2026-10-20)

### Behaviour changes

- **admin:** The paths below a page render the page, e.g. `/tools/cache-purge/unknown`, where the admin rendered no view before.

### Deprecations

- **admin:** The types `Components`, `Component`, `SourceComponent` and `ComponentSchemaBase` are deprecated aliases of `Fields`, `Field`, `SourceField` and `FieldSchemaBase`.
- **admin:** `login.additionalComponents` is deprecated in favour of `login.additionalFields`. It keeps working and logs a deprecation warning.

### New

- **admin:** The types `Fields`, `Field`, `SourceField` and `FieldSchemaBase` name the `fields` of schemas, the union of all field schemas such as the `field` of views, the fields that hold items, and the options that all fields share.
- **admin:** `login.additionalFields` adds fields to the login dialog, named like the `fields` of schemas.
- **admin:** Forms of `useDitoForm()` in pages support lists and trees whose items edit in forms with routes of their own, below the path of the page, e.g. `/upload/sets/0/cuts/1`, also in deep links. Their forms apply their changes to the page's form. Outside of pages, e.g. in dialogs, the lists still need `inlined: true`.

### Fixes

- **admin:** Open deep links at startup instead of the root, also when the views resolve before the first navigation of the router.
- **admin:** Lay out the forms of inlined list items and objects with their `component`, as routed forms do, instead of in rows.

## 5.2.0 (2026-10-20)

### Behaviour changes

- **admin:** The elements of tree items, tree lists and objects are renamed after their blocks, so styles and tests that select them need to follow: `dito-tree-header`, `dito-tree-branch`, `dito-tree-branch__content`, `dito-tree-leaf`, `dito-tree-label` and `dito-tree-info` become `dito-tree-item__header`, `__branch`, `__branch-content`, `__leaf`, `__label` and `__info`, `dito-tree-panel` and `dito-tree-form-container` become `dito-tree-list__panel` and `__form-container`, and `dito-object-content` becomes `dito-object__content`.
- **admin:** A form with `component` but no `fields` throws an error at setup. Before, `component` on forms was ignored.
- **admin:** Setup renames `components` to `fields` and `component` with a schema on views to `field`, so code that reads `components` or `component` from schemas after setup needs to read `fields` or `field`.
- **admin:** The components of the types register globally as `Dito<Name>Type` instead of `DitoType<Name>`, e.g. `DitoTextType`, without aliases for the old names. Apps that place them by their global name need the new names.
- **ui:** `dito-pagination-total` becomes `dito-pagination__total`.

### Deprecations

- **admin:** `DitoField` is renamed to `DitoSchemaField`, which places the fields of the schema in layouts. `DitoField` stays as an alias until 6.0.
- **admin:** `components` is deprecated in favour of `fields`, and `component` with a schema on views in favour of `field`. Both keep working and log a deprecation warning. `component` on other schemas stays the Vue component of forms, sections, `type: 'component'` fields and pages.

### New

- **admin:** Type descriptors can set `alignsBelowLabels: false` for types whose components start at the top of rows with labels, like sections, lists and objects.
- **admin:** Forms with `component` and `fields` lay out their fields with `DitoSchemaField` and `DitoPane`, as sections do.
- **admin:** `useDitoContext()` returns the context of the form, or of the list item, that a component is in.
- **admin:** Pages: a view of `type: 'page'` displays a Vue `component`, e.g. `component: () => import('./CachePurgePage.vue')`, under its `path`, whose route params the component reads with vue-router's `useRoute()`. Pages with required params have no menu item. The component reads the page's context with `useDitoContext()`.
- **admin:** `fields` is the new name of the schema option `components` of views, forms, tabs, sections, panels, inlined lists and objects and custom filters, and of the options of `showDialog()`, e.g. `{ type: 'form', fields: { title: { type: 'text' } } }`. A view's single field is given in `field`, e.g. `{ type: 'view', field: { type: 'list', … } }`. `api.defaults` may use `fields` as well.
- **admin:** `context.submit()` outside of buttons, e.g. in form events, layout components, `useDitoContext()` and field callbacks, submits the form like a click on its submit button, with its `resource`, `onSuccess()` and `onError()`, instead of throwing. The form stays open unless `submit({ closeForm: true })` closes it. Forms without a submit button throw `Unable to submit: The form has no submit button.`
- **admin:** `useDitoForm()` sets up a form in any Vue component, e.g. of a page, with the options of forms and `resource` and `id`: it loads the item of `id`, reloads when `id` changes, creates an item when `id` is `null` and saves it after, and returns the form's context. `DitoSchemaForm` renders it with its buttons, and its default slot lays out the fields with `DitoSchemaField` and `DitoPane`. In pages, leaving the route asks to discard unsaved changes, which the trail and the browser's unload warning show. In dialogs, the form's submit button closes the dialog with the saved item.

### Fixes

- **admin:** Display-only `component` fields no longer pass their item's value to their component, which rendered it as an attribute.
- **admin:** Views of any type with required params in their `path` no longer get a menu item, whose link couldn't resolve, and menus whose items all have required params are hidden.

### Internal

- **admin:** `DitoSchemaInlined` and `DitoSchema` take `bordered`, which displays the header above the content in a border, as in labelled sections.

## 5.1.0 (2026-10-19)

### Behaviour changes

- **server:** Errors that aren't `ResponseError`s, e.g. a plain `Error` thrown in an action, respond with "An error has occurred." instead of their message, unless they have `expose: true` or a status below 500, or `config.env` is `'development'`. Their message still goes to the log and the `'error'` events. Apps throw `ResponseError`s for messages meant for clients, see [Plain errors](docs/guide/server/errors.md#plain-errors).
- **server:** Actions and model queries no longer wrap other errors in `ResponseError`s, and pass them on as they are: plain errors with a status below 500 respond with only their `message`, without `code` or other data, and `'error'` listeners receive the raw error, which often has no `status`.
- **server:** `DatabaseError`s with status 500 or higher respond with "An error has occurred." instead of the database's message, through `expose: false`, which `ResponseError`s take as an option.
- **server:** Logins that fail with other errors than `ResponseError`s below 500, e.g. a plain `Error` in a `before:login` hook, respond with their own status or 500 like other actions, instead of 401 and the login response with their message.
- **server:** Uploads beyond multer's `limits` respond with status 413 for `fileSize` and 400 for the others, with multer's message and `code`, instead of status 500.
- **server:** Errors are logged by their status alone, at level `info` below 500, also when they aren't `ResponseError`s, e.g. of invalid JSON bodies, and errors with `expose: true` are logged too.
- **admin:** Escape also cancels dialogs with only one button, resolving them to `undefined`.

### New

- **server:** Setting an inherited action to `false` drops it, without repeating the actions to keep in `allow`.
- **server:** In the admin's development mode, apps that link Dito.js from a checkout load its admin and UI from their sources, also for their own imports.
- **server:** `UsersController.actionNames` lists the actions of its features, `passkeys`, `totp` and `passwordReset`, e.g. for `allow: ['get', ...UsersController.actionNames.totp]`.
- **admin:** The `align` option places a component vertically in its line: `'top'`, `'center'` or `'bottom'`.
- **admin:** `context.confirm()`, `prompt()` and `alert()` show dito dialogs instead of the browser's native ones.
- **admin:** The `labelledBy` option labels fields by another element, e.g. a text above them.
- **admin:** `context.getValueAt(dataPath)` reads values at data paths relative to the item, like the `dataPath` of schemas, e.g. `'../../font'`.
- **admin:** Display-only `component` fields, without a `default`, need no `modelValue` or value events.
- **admin:** The `component` option of sections lays out their components with a Vue component instead of in rows.
- **admin:** `DitoField` places the components of sections with `component`, with their labels, errors and validation, and passes its slot on to custom components.
- **admin:** `DitoPane` places groups of the components of sections with `component` in rows, with their widths, wrapping and aligned labels.
- **admin:** `context.mergeItem(data)` merges values from the server into the form as if loaded, keeping the user's edits of other values and the dirty state, and clears the errors of the merged values.
- **admin:** `primary: true` gives buttons the look of submit buttons, and the focus in dialogs, without submitting.
- **admin:** `context.request()` takes `abortOnUnmount: true` to end requests when the component unmounts, e.g. of polling components.
- **ui:** The `placement` of `DitoTrigger` and `DitoMenuButton` can center popups on their trigger, e.g. `'bottom-center'`, and `keepInView` shifts them back into the window.
- **ui:** `DitoProgress` shows a progress bar, which the admin's `progress` type uses too.

### Fixes

- **admin:** The account and the Sign In button stay at the right of the header, next to the sidebar's toggle, in every layout: while the sidebar slides, on wide pages and in views without panels. Notifications show at the window's right edge.
- **admin:** The account's menu opens centered below it.
- **admin:** The dialogs for authentication codes and backup codes are wide enough for their labels, like the Security and Change Password dialogs.
- **admin:** The `progress` type honours `min` and `max` also when only one of them is set.

## 5.0.1 (2026-10-19)

### New

- **admin:** The `minWidth` setting of dialogs sets the minimum width of their content.

### Fixes

- **admin:** The dialog of the backup codes fits their label and two codes per line again.
- **admin:** The Security dialog is at least as wide as its Change Password dialog, also when it only shows the password.

## 5.0.0 (2026-10-19)

### Behaviour changes

- **server:** Dito.js handles logins and sessions itself instead of through koa-passport. `app.passport` is removed, and `ctx.req.user` and custom Passport strategies are gone. Existing sessions stay valid.
- **server:** `UserMixin.login()` is now `authenticate()`, which reads the credentials only from the request body and resolves to their user without logging them in.
- **server:** `UserMixin.sessionQuery()` is internal: apps set `sessionScope` instead.
- **server:** `UsersController` needs `app.session`, and `'post confirm-access'` when it routes `patch`, `put` or other actions that need confirmed access, else its setup throws.
- **server:** `UsersController` only treats users of its own model class as logged in, not users of its subclasses.
- **server:** Changing a user's password ends their other sessions. When users change their own password, the session of the request stays logged in.
- **server:** `post`, `patch` and `put` of `UsersController` reject `hash`, and `patch` and `put` need confirmed access of a user of the controller's model class to set passwords or change usernames, also of other users. Without a login, they answer 401, without confirmed access 403 with `confirmationRequired`, and the admin asks the user to confirm.
- **server:** The session cookie defaults to `sameSite: 'lax'`.
- **server:** Session models need an `expiresAt` column, see [Upgrading to 5.x](docs/upgrading-to-5.x.md#sessions).
- **server:** Unused assets are released every hour instead of after writes of asset data.
- **server:** `assets.cleanupTimeThreshold` and `danglingTimeThreshold` are renamed to `deleteUnusedAfter` and `deleteUnsavedAfter`, and the `timeThreshold` option of `app.releaseUnusedAssets()` to `olderThan`. Unknown asset options and invalid durations throw on startup.
- **server:** Actions that a subclass redefines keep the `authorize` of the inherited action unless they set their own, and a subclass's actions object ranks above it. This can open as well as close access.
- **server:** The app always listens to its `'error'` events, also before `start()`, and `log.errors: false` only stops logging them. With it, nothing logs request errors, Koa's fallback included.
- **admin:** Dialogs validate their data on submit, like forms.
- **admin:** The `width` setting of dialogs is the width of their content, without their padding, and takes any CSS length besides pixel numbers. It defaults to `'35em'`, slightly wider than the 480 pixels before.
- **admin:** `@simplewebauthn/browser` and `lean-qr` are required peer dependencies.
- **admin:** Single list views scroll their table between the list header and the buttons, instead of the whole view. Scope buttons no longer shrink their labels, and scroll in their own row when they don't fit.
- **server:** Dito.js uses objection 4.2, see [Objection 4](docs/upgrading-to-5.x.md#objection-4) for the changes that come with it.

### New

- **server, admin:** Logins with passkeys, through `PasskeyService`, see [Passkeys](docs/guide/server/controllers.md#passkeys).
- **server, admin:** Two-factor authentication with TOTP, through `TotpService`, see [Two-factor authentication](docs/guide/server/controllers.md#two-factor-authentication).
- **server, admin:** Password resets by email, with `app.authentication.passwordReset`, see [Password reset](docs/guide/server/controllers.md#password-reset).
- **server, admin:** Security changes need confirmed access, from a recent login or `'post confirm-access'`, see [Confirmed access](docs/guide/server/controllers.md#confirmed-access).
- **server:** Users change their own password through `'post password'` of `UsersController`.
- **server, admin:** The admin offers password changes, passkeys, TOTP and password resets when the users controller at `api.users` in the server's `config.admin.api` routes them, and requests them under their action names below `api.users.path`, e.g. `users/passkey-login`.
- **server:** `CredentialMixin` and `CredentialModel` store the passkeys and TOTP of all user models in one table.
- **server:** `app.name` names the app for passkey managers and authenticator apps.
- **server:** Authorize functions are called with their controller as `this`.
- **server:** Services configured as `true` in `config.services` are set up with their defaults.
- **server:** Started apps delete expired records every hour, through `app.deleteExpiredRecords()` and `Model.deleteExpiredRecords()`: expired sessions, unused assets and the records of models that override it. `config.app.deleteExpiredRecordsEvery` sets the interval, and `dito db:delete_expired_records` runs it once.
- **admin:** `settings.minDuration` keeps dialogs visible for a minimum time.
- **admin:** The `empty` option of lists shows a text while a list has no items.
- **admin:** `context.reload()` reloads the items of the list or object that a component is in.

### Fixes

- **admin:** The admin fits phone windows: the page can't be widened or panned, the overlay menu closes from its title bar, wide tables, scopes and header tabs scroll, and dialogs fit the window.
- **admin:** Password managers no longer offer to sign in on edit forms, and fill in the password dialogs of the logged-in user, which pass them the username.
- **server:** Empty `PATCH` requests to existing members answer with the unchanged member instead of 404.
- **server:** Logins with unknown usernames take as long as wrong passwords, and usernames and passwords that aren't strings answer like wrong ones.
- **server:** `super` calls work in actions in the options form, e.g. `{ handler, parameters }`, instead of throwing.
- **admin:** Dialog buttons that are wider than their components stay off the dialog's edges.
- **admin:** Failed logins show the message of the server's response.
- **admin:** Errors of `context.request()` carry the `status` of their response.
- **admin:** Lists outside of routes, e.g. in dialogs, keep their scope, page, order and filters to themselves instead of using the route's.
- **server:** Inserts of several models at once handle the asset files of all of them, where models after the first were skipped when the first had no asset data.

## 4.8.0 (2026-10-18)

### Behaviour changes

- **router:** Paths without a route for the request's method respond with 404 instead of 405 or 501 (#328).
- **router:** HEAD requests run the GET route of their path. GET handlers with side effects need to check `ctx.method` (#329).
- **router:** Methods can be passed in any case to `add()`, `find()` and `getAllowedMethods()` (#335).
- **router:** Routes with `*` or `**` inside a segment, e.g. `/files/*.json`, or with a param inside a segment after `**`, throw when added.
- **admin:** The login and logout labels read "Sign In" and "Sign Out" (#344).
- **admin:** Dialogs focus their submit button, also in confirmations, so Enter confirms.
- **admin:** Fields only validate on blur when they were edited.
- **server:** A place in the data that several overlapping asset data paths reach, e.g. `'content.items[**].file'` and `'**.file'`, counts once and uses the first path's storage. Apps with overlapping paths should run `db:recount_assets` after upgrading (#385, #387).
- **utils:** `debounceAsync()` resolves each call with the result of its own run, and `cancel()` only settles calls that still wait (#347, #349).
- **utils:** `equals()` never treats values of different types as equal, and compares typed arrays element by element (#373).
- **utils:** `*` in `getValueAtDataPath()` keeps values that are arrays instead of merging them (#357).
- **utils:** `normalizeDataPath()` and `resolveDataPath()` throw for a `..` that leads above the root (#358).
- **utils:** `capitalize()` doesn't start new words after digits, e.g. `'1st'`. This can also change the column names of generated join tables (#356).
- **utils:** `escapeHtml()` escapes single quotes (#359).
- **utils:** `isAbsoluteUrl()` only accepts valid characters in schemes (#360).

### New

- **ui:** `DitoMenuButton` takes `floating`, which opens the menu as a separate panel below the button (#344).
- **admin:** The account menu opens as a floating panel (#344).
- **utils:** `isTypedArray()` checks for typed arrays, including Node.js buffers (#350).

### Fixes

- **router:** Fixes to matching `*`, `**` and params next to each other (#330–#334).
- **router:** A trailing slash in the `prefix` option is ignored (#336).
- **admin:** Color fields validate the color typed into them on blur (#390).
- **admin:** Everything behind the topmost dialog is inert.
- **server:** `toJSON()` no longer replaces a record's own asset files with the signed copies (#388).
- **utils:** `isUrl()` stays fast for long invalid URLs, and accepts URLs ending in `?` or `#` (#348).
- **utils:** `clone()` copies typed arrays and Node.js buffers (#350).
- **utils:** `deindent` interpolates `null` and `undefined` (#352).
- **utils:** `toCallback()` calls its callback only once (#353).
- **utils:** `flatten()` handles arrays of any length (#354).
- **utils:** Invalid data paths, e.g. numbers, throw a clear error (#369).

## 4.7.2 (2026-10-16)

### New

- **admin:** The zips that `clipboard: { interchange: true }` downloads store their files under their names, e.g. `files/cover.png`, instead of their storage keys, numbering different files of the same name, also when they only differ in case. Zips downloaded with 4.7.0 and 4.7.1 still upload (#323).

### Fixes

- **admin:** Lists whose value isn't an array, e.g. an object that the app converts with `computeValue()`, keep their value when the data is loaded, copied, pasted and saved, instead of being handled as one item of the list's form, e.g. its `default` form, which added that form's values to them and left out their other keys. Their values are no longer validated or given the computed and default values of that form.

## 4.7.1 (2026-10-16)

### New

- **server:** The references of `app.getAssetReferences()` include the `config` of the model's asset data path that they were found through, e.g. to read `readDimensions`.

## 4.7.0 (2026-10-16)

### Behaviour changes

- **server:** `PATCH users/self` runs the `member.patch` action of `UsersController` with all its settings and hooks. The `'patch self'` collection action of 4.6.0 is removed: remove it from `collection.allow` and from overrides.
- **server:** Relation controllers authorize their parent member after the parameters are validated, and asset uploads on relations always need the parent's `patch` authorization. `handleRequestAuthorization()`, `authorizeMember()` and `getActionAuthorize()` are removed.
- **server:** `getMember()` uses `member.get` only where `allow` routes it, and otherwise fetches the member by id through `fetchMember()`.
- **server:** Validation:
  - The validator runs Ajv with `strictSchema`, `strictNumbers` and `strictTuples`, so schemas with unknown keywords, e.g. `item` instead of `items`, throw when the app sets up its models. Fix the schema, or pass `new Validator({ options: { strictSchema: false } })`, see [Validator](docs/api/server/validator.md#constructor).
  - `nullable` properties with a model type or a `$ref` get the defaults of the referenced schema, and their own `default`.
  - `$validateGraph()` reports only the errors of related models for relations, and applies their defaults, unless it validates a patch.
  - The "must match "else" schema" errors of `if` keywords are left out.
- **server:** Assets:
  - Asset files count one reference for each place that stores them, also several in one record. Run `db:recount_assets` after upgrading.
  - `releaseUnusedAssets()` removes unused assets after `assets.cleanupTimeThreshold` and unsaved uploads after `assets.danglingTimeThreshold`, instead of after the sum of both. With `cleanupTimeThreshold: 0`, unused assets are removed right away: to keep files, use a long threshold, e.g. `'100y'`.
  - `releaseUnusedAssets()` keeps assets that data still references despite a count of 0, and corrects their count. Unused assets are released after the write's transaction completes, so rollbacks can't lose files.
  - `handleAddedAndRemovedAssets()` throws an `AssetError` when an added file's asset was released in the meantime.

### New

- **server:** `app.recountAssets()` and the `db:recount_assets` command correct the reference counts of all assets, and `app.getAssetReferences()` finds every place that stores an asset file, see [recountAssets()](docs/api/server/application.md#recountassets).
- **admin:** `clipboard: { interchange: true }` adds a menu to the Copy and Paste buttons to download the data with its files as a zip, and to upload it again, e.g. into another installation, see [Download and Upload](docs/guide/admin/forms.md#download-and-upload). `interchange: { filename }` names the downloads. Requires the new peer dependency `fflate`.
- **ui:** `DitoMenuButton`:
  - Items take an `icon`, shown instead of their label, and the icon set has `archive-download` and `archive-upload`.
  - `cover: false` attaches the menu below the button.

### Fixes

- **server, databases:**
  - `Model.count()` and the `count` action count rows on SQLite and MySQL.
  - `truncate()` no longer applies the default scope of the model.
  - Relating several models to a many-to-many relation works on SQLite and MySQL.
  - With `better-sqlite3`, `Date` values in queries match stored dates, and a failed commit no longer makes every later transaction fail.
  - `log.sql` logs the rows of SQLite responses as arrays.
  - Upserts and array saves use the knex passed to `query()`.
  - Constraint violations at commit, e.g. of deferred foreign keys, respond with 409 instead of 500.
- **server, validation:** Typed objects with properties in `allOf` no longer reject each other's properties.
- **server, assets:** Writes of several records count the asset references of each record, so deleting one no longer releases files that others still store.
- **admin:**
  - Upload fields break long file names instead of widening their table.
  - The trail of the header scrolls where the header is too narrow for it.
  - The menu and the sidebar slide in and out without their content's layout changing.
  - The account menu opens below the user name.
  - Cancelling the object form of a view with a single `component`, e.g. the account settings, returns to the admin's root.
  - Downloads of `clipboard: { interchange: true }` are named after the form and item label, e.g. `Page Home.zip`.
- **ui:** Tab moves through the items of an open `DitoMenuButton` instead of closing it.

## 4.6.0 (2026-10-16)

### New

- **server:** `FromModel` derives the instance types of models from their `properties` and `relations` declared `as const`, see [Deriving types](docs/guide/server/models.md#deriving-types).
- **admin:** `account.settings` in the options of `DitoAdmin` takes a form that edits the logged-in user, opened through a Settings item in the account menu at `/account/settings`, without an item in the main menu. It loads and saves the user through `api.users.self`, by default `users/self`, and shows the changes in the account menu right away.

### Fixes

- **server:** The `ModelProperties` type accepts nested `properties` of objects without `nullable: true`, and tuples as JSON Schema 2020 declares them, with `prefixItems` and `items: false`, as the validator expects.
- **server:** The `ModelProperties` type accepts `$ref` without `type`, `definitions` with object schemas, and the types that Dito.js adds, e.g. `'asset'` and model names.
- **admin:** The labels of lists with `collapsible: 'all'` expand or collapse all items when clicked, not only their double chevron, and their keyboard focus ring encloses the chevron and the text, like the labels of collapsible sections. The double chevron lines up with the chevrons of the items, at the same distance from the text.
- **admin:** Long labels of full-width components, e.g. lists in inlined forms, are clipped with an ellipsis again, instead of widening the form.
- **admin:** Inputs with label objects, e.g. `{ text, suffix }` or `{ html }`, use the text of the label as their title, instead of passing the object and causing a Vue warning.
- **admin:** The details of the active tree item, e.g. "2 items", are shown in translucent white, readable on its blue background.

## 4.5.1 (2026-10-15)

### Improvements

- **admin:** Upload fields show their copy and paste buttons before the upload and remove buttons, and show them and the drag handles of their files only on hover or focus, like inlined forms. The hidden buttons keep their space, so the table doesn't shift.
- **admin:** Open inlined forms show only their edit and remove buttons, like collapsed ones, and their other buttons on hover or focus. The hidden buttons keep their space, so the header doesn't shift.

### Fixes

- **admin:** The suffixes of collapsible labels, e.g. from `itemLabel()`, show again and are clipped with an ellipsis, instead of running out of the label and widening the form.
- **ui:** Building the admin no longer warns about the deprecated Sass `if()` function.

## 4.5.0 (2026-10-15)

### Behaviour changes

- **server:** Two actions of the same type with the same identifier in hook keys throw when the controller is set up, e.g. `'get :token'` and `'get token'`: change the route of one of them.
- **server:** `@ditojs/build`, `vite` and `@vitejs/plugin-vue` are optional peer dependencies, loaded only to build the admin or serve it in development: install them as dev dependencies of the app. `app.defineAdminViteConfig()` and `defineViteConfig()` of `AdminController` return promises, which Vite awaits as the default export of `admin.vite.config.js`.
- **admin:** Labels, the results of `itemLabel()`, `info` and the values of `label` components are text unless they're given as `{ html }`: strings show as they are, e.g. `&` and `<b>`, where labels and the strings returned by `itemLabel()` were HTML. Labels and callbacks that return HTML return `{ html }` instead. Labels show as text in tabs, the menu, the trail, column headers, buttons and accessible names, also for `{ html }`. `context.formLabel` is the text of the form's label, and `context.itemLabel` the text of the item's label, which was HTML: notifications that interpolate it pass it as `text`. `context.itemLabelText` is removed, use `context.itemLabel`.
- **admin:** `onToggle()` of collapsible sections and inlined forms also fires when the admin expands them to show a field, e.g. one with a validation error.
- **admin:** `clipboard` on lists copies and pastes the list as a whole, and doesn't add copy and paste buttons to the inlined form of `components` anymore: give the items a clipboard through `form: { components, clipboard }`, or a form with its own `clipboard`.

### New

- **server:** Hooks identify custom actions by their method and path, with hyphenated parameter names and without wildcards, e.g. `'before:member:get-tech-doc-format'` for `'get tech-doc-:format'`. `ctx.action.identifier` holds the part after `before:` or `after:`, e.g. `'member:get-tech-doc-format'`.
- **server:** `before` and `after` options of actions, hooks of the action only, which run after the controller's hooks.
- **admin:** `{ html }` on `label`, the results of `itemLabel()` and `info`, which renders its HTML, and `TextOrHtml` and `SchemaLabel` types for them. Filter placeholders use the text of `{ text }` and `{ html }` labels.
- **admin:** `clipboard` on upload fields, with copy and paste buttons next to the upload button, which copies their files and pastes them into other upload fields, adding the files that aren't there yet.
- **admin:** `validate()` on all types, which validates values that aren't empty with a callback, together with the other rules: it receives the context with the value after `formatValue()`, and returns `false` to fail with "is invalid", or a message to fail with.
- **admin:** `clipboard` on lists, with copy and paste buttons in the row of the label, or in the row of the scopes and pagination without a label: copying copies the loaded items, like forms copy theirs, as `{ items }`, and pasting appends them to `creatable` lists of the same name, each created with the form of its `type`. Items without a creatable form are left out. Lists with their own `resource` don't support it and warn.
- **admin:** `collapsible: 'all'` on lists, which adds a double chevron before the label that expands or collapses all loaded items at once, or at the start of the row of the scopes and pagination without a label. The items fire their `toggle` events, as when clicked.
- **admin:** Buttons in the header collapse the menu and the sidebar, which the browser remembers. On small screens, they hide and open as overlays: the sidebar below 1200px, the menu below 800px.
- **ui:** `.dito-chevron` of sections, inlined forms and tree items is a stroke icon like the others instead of a triangle, and `.dito-chevron--double` shows two chevrons. The focus rings of collapsible labels and tree items enclose only their chevron and label.

### Fixes

- **server:** Saving copies the files of assets from another storage than their field's, e.g. pasted from another upload field, to the field's storage under a new key, instead of referring to a file that the storage doesn't have.
- **server:** Wildcard hooks such as `'before:*:*'` and `'before:actions:*'` run for actions with route parameters too.
- **admin:** The labels of upload fields point to their inputs, which use the component path as their id, like the inputs of other types.
- **admin:** Trees and their items have the `tree`, `treeitem` and `group` roles, and sections the `region` role with their label, like lists and panels.
- **admin:** `clipboard` on objects applies to their `form`, not only to the inlined form of `components`. Forms with their own `clipboard` keep it.

### Deprecations

- **server:** Hook keys that name custom actions by their keys, e.g. `'before:member:get tech-doc-:format'`, keep working until 6.0 with a deprecation warning that names the new key.

## 4.4.0 (2026-10-14)

### Behaviour changes

- **admin:** `defineType()` throws for unknown descriptor keys, naming the replacement of the keys of 3.x, e.g. `excludeValue` or `processSchema`, and for the names of built-in types unless the descriptor has `override: true`.

### New

- **admin:** `placeholder` on selects, shown while no option is selected.
- **admin:** `taggable: { label, value }` on multiselects converts the typed text into the label and value of added options, and selects existing options with the converted value.

### Fixes

- **admin:** Tree items show the `prefix` and `suffix` of labels returned by `itemLabel()`.
- **admin:** Code fields with `null` values keep the form clean when they mount.
- **admin:** Rows with sections or inlined objects whose forms show labels align their other components with the labels.

## 4.3.0 (2026-10-14)

### Behaviour changes

- **admin:** Disabled sections and panels disable the inputs and buttons inside them, also in nested sections, instead of only greying them out. Loading forms and views no longer grey out their components, the loading spinner shows it.
- **admin:** Clipboard data holds the labels of related records outside the copied data instead of their ids, e.g. `author: { $label: 'Jane Austen' }`, and pasting resolves them through the options of the fields. Labels that match no option or several paste `null`, or are left out of multiple values, and a notification lists them. `clipboard.copy()` and `clipboard.paste()` see the labels instead of the ids.
- **admin:** `new DitoAdmin()` warns about each unknown option, and its types reject them: options other than `dito`, `api`, `views`, `login` and `spinner`. `admin.options` is typed with `login` and `spinner` only.

### New

- **admin:** `search` on multiselects turns on searching without `searchable: true`, which `searchable: false` still turns off. Other types warn about `search` when they're set up, as they ignore it.
- **ui:** `DitoDateTimePicker` supports `show`, `update:show`, `placement` and `target`, like `DitoDatePicker` and `DitoTimePicker`.

### Deprecations

- **admin:** `context.nested` is internal: `value` is `undefined` when a context describes an item.
- **admin:** `type: 'value'` replaces `type: 'computed'`, `'data'` and `'hidden'`, which keep working until 6.0 with a deprecation warning, and `ValueSchema` replaces `ComputedSchema`, `DataSchema` and `HiddenSchema`, which stay as deprecated aliases.

## 4.2.0 (2026-10-14)

### Behaviour changes

- **admin:** Lists, `checkboxes` and multiselects with `multiple` never hold `null`: a stored `null` loads as their `default`, or `[]`, without making the data dirty. Multiselects with `multiple` default to `[]` like checkboxes, and their clear button sets `[]`, so new and cleared multiselects are sent as `[]` instead of `null`. To store empty values as `null`, return it from `serializeValue()`. Objects and single choices keep `null`.
- **admin:** `required` rejects empty arrays, so required lists and fields with multiple values need at least one entry. The server's `required` still accepts them.

### Fixes

- **ui:** Date and time pickers show their value again when the focus leaves text that isn't a valid date or time, instead of keeping the text.

## 4.1.1 (2026-10-13)

- **admin:** Writes to values of list items and objects that their forms don't show, e.g. a `price` that `onLoad()` calculates, don't make the data dirty, as 4.1.0 described: only changes of fields that are saved are edits.
- **server:** `Service.configure(config)` is internal again: override `initialize()`, `start()` or `stop()` instead, which need no `super`.
- **server:** Services take an optional `config` as their third constructor argument, e.g. `new MailService(app, 'mail', config)` in tests, like storages.
- **server:** Storages set themselves up in an internal `setup()` again, and `initialize()` is an empty hook, so subclasses of the built-in storages don't need to call `super`.

## 4.1.0 (2026-10-13)

The first release of Dito.js 4, which includes the withdrawn 4.0.0, so these notes list all changes since 3.5.0. The admin is rebuilt around its data: forms, dialogs and panels keep their edits, dirty state and errors also for fields that aren't rendered, nested forms edit drafts, and callbacks receive typed contexts instead of components. See [Upgrading to 4.x](docs/upgrading-to-4.x.md) for what apps need to change.

### Behaviour changes

- **admin:** The value hooks are renamed: `format()` → `formatValue()`, `parse()` → `parseValue()`, `compute()` → `computeValue()` and `process()` → `serializeValue()`. The old names throw, except `format()` on date and color types, where `format` is the format setting: rename these by hand, see [Value hooks](docs/upgrading-to-4.x.md#value-hooks).
- **admin:** Schemas can't define `methods`, `computed`, `watch` and `data`, and handlers like `onClick()` or `itemLabel()` are called with their context only, without the component as `this`: use plain functions, `onChange()` and module state, see [Methods, computed, watch and data](docs/upgrading-to-4.x.md#methods-computed-watch-and-data).
- **admin:** Schema options, see [Schema options](docs/upgrading-to-4.x.md#schema-options); the old options throw:
  - `formats` of the date types is `format`, and the date strings of loaded data become `Date` objects.
  - Trees open their items with `collapsed: false` instead of `open: true`. `collapsed` is `true` by default and can be a callback.
  - `relate` takes the key to relate options by, e.g. `relate: 'code'`, instead of `relateBy`, and `groupBy` is `options.group`.
  - `format: 'name'` of the color type is removed: use a hex format, e.g. `'hex'`.
  - `nested` only works on sections and panels.
  - Options that were never read are removed from the types, e.g. `defaultSort` and `defaultScope` of sources and `idKey` of forms.
- **admin:** Relative paths in `options.dataPath` and in the `dataPath` of the `computed`, `data` and `hidden` types are relative to the item instead of the field, so they need one `../` less: `'../authors'` becomes `'authors'`. The `match` of `validate()` resolves the same way, and `..` above the root throws.
- **admin:** Events, see [Event handlers](docs/upgrading-to-4.x.md#event-handlers):
  - Declare handlers as `on…` properties, e.g. `onClick()`. `events: {}` is deprecated until 6.0, and an `on…` handler of the same event wins over it.
  - An `onClick()` on the submit or cancel buttons of forms and dialogs replaces their default handler: call `context.submit()`, `context.closeForm()` or `context.closeDialog()` from it.
  - Forms fire `onSuccess()` after saving, with `context.isCreating`, and nested forms `onApply()` when they apply their draft, instead of `create` and `submit`, which throw.
  - `onToggle()` with `context.collapsed` replaces `onOpen()` with `context.open`.
  - `input` fires for each edit in all types and bubbles like `change`. Returning `false` from a handler of either stops it from bubbling.
  - Date, datetime and time fields fire `change` once the edit is done.
  - Errors thrown by handlers reach `onError()` as they are, instead of wrapped in an `AggregateError`: read `error.message`.
- **admin:** Contexts, see [Contexts](docs/upgrading-to-4.x.md#contexts):
  - Contexts don't expose components anymore, e.g. `component` or `formComponent`: what callbacks used them for are context members, listed under New.
  - Renamed members: `query` → `routeQuery`, `index` → `valueIndex`, `processedItem` → `serializedItem` and `processedRootItem` → `serializedRootItem`. `sourceComponent.query` is `context.sourceQuery`.
  - `dialogComponent.resolve(value)` is `context.closeDialog(value)`, `formComponent.setData(data)` and `schemaComponent.resetData()` are `context.resetItem(data)` and `context.resetItem()`, and the validation members of components are `context.validate()`, `isValid()` and `clearErrors()`. `dialogComponent.reject()`, `applyCleanChanges()`, `filterData()`, `navigateToComponent()` and `navigateToRouteComponent()` are removed.
  - `context.navigate()` resolves to whether the navigation happened, and `getResourceUrl()` without arguments throws when there is no resource.
  - Each context describes its own `item`, with `itemDataPath`, `itemIndex` and `parentItem`: in the events of forms and sections and in list buttons, 3.5 gave those of the item one level up. `context.value` is `undefined` there.
  - In panels with their own data, `item` is the panel's data and `rootItem` the page's. In dialogs, `rootItem` is the dialog's data.
  - `onSuccess()` and `onError()` of submit buttons get the same context as their `onClick()`.
- **admin:** Code outside of callbacks reaches the admin's services through `admin.context`, and its `settings` replace `window.dito`, see [Admin services](docs/upgrading-to-4.x.md#admin-services). `closeNotifications()`, `rootComponent`, `registerLoading()`, `meta.api` and `meta.schema` of routes, and `api.base` are removed: `dito.base` is the base of the routes.
- **admin:** Custom components don't get `DitoMixin` and `TypeMixin` anymore: they receive `schema`, `context` and `modelValue`, and emit `update:modelValue` and `change`, see [Custom components](docs/upgrading-to-4.x.md#custom-components). The admin's own components are internal, and their actions, e.g. `request()` and `navigate()`, are context members.
- **admin:** Types are defined with `defineType(descriptor)` instead of `admin.register()`, with renamed options, and `processSchema()`, `processValue()` and `getTypeValidations()` are `setupSchema()`, `serializeValue()` and `getValidations()`, see [Custom types](docs/upgrading-to-4.x.md#custom-types).
- **admin:** TypeScript types, see [TypeScript types](docs/upgrading-to-4.x.md#typescript-types):
  - `SchemaOpen` is `SchemaToggle` and `OpenEventHandler` is `ToggleEventHandler`. `HTTPVerb` (use `HttpMethod`), the mixin types and the types of component instances are removed.
  - Many types are renamed and keep working as deprecated aliases, e.g. `DitoContext` → `SchemaContext`, `DitoGlobal` → `GlobalConfig` and `Form` → `FormSchema`.
  - The types follow what the admin reads, and options that were missing are typed.
- **server:** TypeScript types: `HTTPMethod` is `HttpMethod`, as a deprecated alias. `ApiConfig` has no `dateFormat` and `resources`: set `resources` on the admin's `api`. Custom keywords receive `instancePath` instead of `dataPath`. The types follow what the server reads, e.g. `Authorize` takes settings by action name, and options that were missing are typed.
- **admin:** `.dito-form-nested` and `DitoFormNested` are `.dito-form--embedded` and `DitoFormEmbedded`, and the deprecated `$pulldown-*` SCSS variables are removed.
- **ui:** `$ease-put-quint` is `$ease-out-quint`, `.dito-trigger-disabled` is `.dito-trigger--disabled`, and `.dito-popup-{placement}` is `.dito-popup--{placement}`.
- **ui:** `DitoDatePicker`, `DitoTimePicker` and `DitoDateTimePicker` emit `change` once the edit is done, and `update:modelValue` for each value. The `disabledDate`, `disabledHour`, `disabledMinute` and `disabledSecond` props are removed, see [UI](docs/upgrading-to-4.x.md#ui).
- **ui:** `DitoButton` with a `verb` and without `text` is labelled by its verb, and `getVerbButtonAttributes()` doesn't take `hasText` anymore.
- **build:** `@ditojs/admin` and `@ditojs/ui` are only published as ES modules, and all packages have `exports` maps with `import` only: `require()` and imports of internal files, e.g. `@ditojs/server/src/…`, fail. `defineViteConfig()` doesn't read `rollupOutput` anymore, see [Packages and builds](docs/upgrading-to-4.x.md#packages-and-builds).
- **utils:** `stripTags()` is removed: use `stripHtml()`. `setDataPathEntries()` is `setEntriesAtDataPath()`, and `escapeRegexp()` is `escapeRegExp()`.
- **utils, server:** `**` in the middle of data paths, also in the `assets` of models, matches zero or more levels, like in `.gitignore`: `a/**/c` matches `a/c` too.
- **server:** Services and storages, see [Services and storages](docs/upgrading-to-4.x.md#services-and-storages):
  - `Service.setup(config)` is `configure(config)`, and the application starts and stops its services itself: an overridden `setup()` isn't called anymore.
  - Storages are created with `constructor(app, name, config)` and named by their key in `config.storages`. `app.addStorage(config, name)` needs the name, and the async `initialize()` replaces `setup()`.
- **server:** Queries, see [Queries](docs/upgrading-to-4.x.md#queries):
  - `upsert(data)` saves models by the ids in the data, patching those that exist and inserting the others, instead of patching what the query matches. Its `update` and `fetch` options are removed.
  - Collection `PUT` and `PATCH` requests reject models without ids with a 400 error, and the array forms of `patchAndFetch()` and `updateAndFetch()` throw for them: create them with `POST` or `insertAndFetch()`.
  - These methods and array inserts outside of PostgreSQL run in a transaction, so a failure rolls back the models saved before it.
  - Outside of PostgreSQL, arrays passed to `insert()` are inserted without their relations, as in PostgreSQL: use `insertDitoGraph()` or `insertGraph()` for graphs.
  - Text filters without an operator search like `contains`, instead of not filtering.
- **server:** Validation, see [Validation](docs/upgrading-to-4.x.md#validation):
  - `discriminator` keywords are applied: each variant of the `oneOf` needs a fixed `type` in its `properties`.
  - Objects that combine parts through `allOf`, `anyOf` or `oneOf` without their own `properties`, and `$ref`s to definitions like `'#Address'`, reject unknown properties. Set `unevaluatedProperties: true` to allow them.
  - `type: 'color'` only accepts hex colors: use `type: 'string'` or `type: 'object'` for others.
- **server:** Deprecations are removed, e.g. the scope prefixes `-` and `#` (use `!` and `@`), and `TimeStampedMixin`, `getDitoObject()`, `initialized` and others are renamed, see [Removed deprecations](docs/upgrading-to-4.x.md#removed-deprecations) and [Renames](docs/upgrading-to-4.x.md#renames).
- **server:** The admin's HMR is served through the app's server: remove `server.hmr.port` from the admin's Vite config.
- **admin:** Dirty state and saving, see [Dirty state and saving](docs/upgrading-to-4.x.md#dirty-state-and-saving):
  - Forms are dirty once their data is edited, until it's saved, applied or loaded again: reverting an edit leaves them dirty.
  - Only writes of values that a field shows and that are saved are edits, not those of `exclude` fields or of sources with their own resource. Writes through `item`, `parentItem`, `rootItem` and `value` are edits; code that changes values in place calls `context.markDirty()`.
  - Views, dialogs and panels without a button of type `submit` are never dirty.
  - Save responses and `context.resetItem(data)` merge into the data in place, so open nested forms keep their edits.
  - Leaving a form while it saves waits for the save, and submitting waits for uploads and loads without the 30 second limit of 3.5.
  - Saving the forms of tree items' children doesn't reload the tree.
- **admin:** Nested forms without `mutate: true` edit a draft of their item, which OK merges into the parent and Cancel discards, see [Nested forms](docs/upgrading-to-4.x.md#nested-forms). Open forms follow their item when it moves, and close when it's removed.
- **admin:** Errors stay with their values when sections collapse, tabs switch and items move, and any change of a value clears them. Errors of values without a field of their own show on the field around them, and rows and tree items with errors inside are marked, see [Errors](docs/upgrading-to-4.x.md#errors).
- **admin:** Cells and item labels show values as their types display them, e.g. dates, and selects keep values that their options lack, showing them as unavailable. Tabs render once they're selected.
- **admin:** Object defaults of `api.defaults` only fill in what schemas leave out, and the create menu of lists offers forms by `creatable` only, not by their `if` or `visible`.
- **admin:** Routes, requests and the clipboard, see [Routes, requests and the clipboard](docs/upgrading-to-4.x.md#routes-requests-and-the-clipboard):
  - The URLs of forms of lists in nested sections and inlined objects contain the container's name, e.g. `/books/1/contents/notes/2`, and tree items with a resource are addressed by id.
  - `request({ cache: 'local' })` caches while the route is shown, and dialogs have their own local cache.
  - Pasting writes the copied values into the item, which keeps its id and position, and copied related items get new temporary ids.

### New

- **admin:** Context members for what callbacks used components for, e.g. `isDirty`, `isCreating`, `validate(match)`, `isValid(match)`, `clearErrors(match)`, `markDirty()`, `resetItem(data)`, `submit()`, `closeForm()`, `closeDialog(value)`, `showDialog()` and `getSchemaValue()`, see [New features](docs/upgrading-to-4.x.md#new-features). `match` takes data paths with `*` and `**`, regular expressions or functions.
- **admin:** Values:
  - `deserializeValue()` converts stored values to edited ones, and `serializeValue()` returning `undefined` leaves out the key. Types can define both.
  - `serializedItem` and `serializedRootItem` are available in all callbacks.
- **admin:** Events:
  - Handlers of bubbled events receive `currentDataPath`, the data path of the component whose handler runs.
  - Forms fire `onCancel()`, and a value returned from their `onSuccess()` or `onError()` suppresses the notification.
  - Trees fire `onToggle()` with `context.collapsed`.
- **admin:** `itemLabel` and `itemLabelText` hold the label of the form's item in all callbacks inside a form, and option labels receive `context.isSelected`.
- **admin:** Type descriptors can state `rendersLabel`, `submitsData` and `hasEmbeddedForms`, display values with `getDisplayValue()`, load options with `getOptionsDataSchema()`, and take an array as `type`.
- **admin:** Custom components are typed with `CustomComponentProps` and `CustomComponentEmits`, can emit `focus` and `blur`, and receive `errorsElementId`.
- **admin:** `multiple` of uploads, `lines` of textareas and markups, and `placeholder` of multiselects take callbacks, lists with `wrapPrimitives` support routed forms, and panels with `nested: true` hold their values under their name.
- **admin:** The types `AdminContext`, `AdminUser` and `TypeDescriptor`, and the SCSS variable `$error-bar-width`.
- **server:** `ApiConfig` has `formats` and `timeout`, and `ApiResource` has `method`, `id` and `query`.
- **utils:** `resolveDataPath(dataPath, path)` resolves `path` relative to `dataPath`.

### Fixes

- **admin, nested forms:**
  - Applying a nested form no longer drops or serializes values twice, and cancelling it leaves no temporary ids in the parent.
  - Removing an item before an open nested form's item no longer switches the form and drops its edits.
  - Copying no longer carries other items' ids into pasted items.
- **admin, routes and resources:**
  - Lists in forms shared by several views, lists with their own `path`, lists in nested sections, and lists with names like `sourceURLs` open the right forms.
  - Lists linked to views with several components get correct edit links and can create items.
  - Relative resources resolve against the nearest form or list with a resource, e.g. `pages/1` instead of `pages/pages/1` in trees.
- **admin, events:**
  - The `on…` handlers of sections fire, and `click` events of buttons bubble through all schemas above.
  - `onError()` of buttons that calls `context.notify()` replaces the default notification.
- **admin, fields:**
  - `markup` edits that don't blur the editor, e.g. links, are written right away, and the focus returns to the editor after the link dialog.
  - Saving with an error in a collapsed section or inlined form opens it and focuses the field.
  - `rules: { name: false }` removes the rule.
  - The `if` of components of panels with their own data only runs with that data.
- **admin, other:**
  - `spinner: null` hides the header's spinner, and `admin.el` holds the mounted element.
  - `showDialog()` works without `buttons` or `components`.
  - `creatable` callbacks that return `{ label, query }` work for lists, and the create button of sources with a single `disabled` form is disabled.
  - Lists with `columns` as an array label their items by the first column.
  - Tree items with `null` children sort as empty lists.
- **utils:**
  - `isEmpty()` checks the size of `Map` and `Set` and never treats dates as empty.
  - `setValueAtDataPath()` errors print the path with `/`.
  - `isCreditCard()` no longer accepts numbers that only start like a card number.
  - `debounceAsync()` keeps working after `cancel()` and with `immediate`.
  - `getEntriesAtDataPath()` no longer adds a trailing slash for trailing wildcards, which wrote `assets` to the wrong key.
- **server, controllers:**
  - `authorize: false` on an action or controller denies access, where it was skipped.
  - The `authorize` of a `UsersController` doesn't apply to `login`, `logout` and `session`, and logins of users without a password hash fail with 401 instead of 500.
  - `allow: ['*']` on `collection` and `member` routes all actions.
  - `{ from: 'member' }` parameters are left out of parameter validation.
  - Controllers that override `relations` keep the relation and member actions of their base.
  - `CollectionController` is exported.
- **server, models:**
  - `UserMixin` hashes passwords of a custom `passwordProperty`, and calls the `setup()` of the model it extends.
  - Foreign keys that relations add to related models no longer go missing when the related model is registered first.
  - `upsertAndFetch()` and the array forms of `patchAndFetch()` and `updateAndFetch()` return all saved rows regardless of the `default` scope.
  - `hooks` accept arrays of handlers.
  - A JSON Schema `required` array on a property no longer makes the property itself required.
  - `getPropertyOrRelationAtDataPath()` leaves array wildcards out of relation expressions (#214).
- **server, other:**
  - `db:create_migration` creates valid columns for `type: 'asset'`, model types, `type: 'color'` and `$ref` properties, uses `increments()` only for integer keys, and names join table columns like the relations do.
  - `db:seed` exits with an error code when a seed fails.
  - The `assets` and `logger` options of one application no longer change the defaults of later ones.
  - Files uploaded to S3 storages without `url` get the S3 url.

### Internal

- The admin is written in TypeScript where it was rebuilt, and its components use `setup()` and composables instead of mixins.

## 3.5.0 (2026-10-11)

### Behaviour changes

These changes close security holes or fix data loss, but existing apps may notice them:

- **server (security):** Relation requests are authorized for their parent member: accessing a relation requires the parent's member `get` authorization, changing it also its member `patch` authorization unless the relation's action has an `authorize` setting of its own, also when `allow` doesn't route these actions, with `'$owner'` and `'$self'` referring to the parent (#207). The parent is resolved through its `member.get` and scope, with one extra lookup per relation request, so relations of hidden parents answer 404; before, relation actions without their own `authorize` setting were accessible without any authorization.
- **server (security):** dito's graph methods, `upsertAndFetch()`, the arrays of `patchAndFetch()` / `updateAndFetch()` and `insert()` with arrays reject objection's graph control properties `'#dbRef'`, `'#unrelate'` and `'#delete'` with a `GraphError` (400), as they let clients relate rows of other parents and override `noUnrelate` / `noDelete`. This reverts the keeping of `'#unrelate'` / `'#delete'` in related references of 3.3.1 and 3.4.0; code that needs them can use objection's own `insertGraph()` / `upsertGraph()`. `'#id'` and `'#ref'` are still accepted.
- **server (security):** Unsigned asset files from allowed import sources (`allowedImports`) are only accepted with keys in the format of generated keys, and disk storages keep their file paths inside their folder. Before, the keys of such files weren't checked and could address files outside the storage folder.
- **server:** Array `patchAndFetch()` / `updateAndFetch()` / `upsertAndFetch()` and collection `PATCH` / `PUT` requests only save the models themselves, like `patch()` / `update()` of single models: their related models are left alone instead of being updated or inserted. Use the `*DitoGraph()` methods to save relations (#206, closes #191).
- **server:** Requests with transactions fail when committing fails, e.g. on deferred constraints, instead of answering with success while knex silently loses the data (knex#6141).
- **admin:** `emit()` calls its callbacks like `EventTarget` dispatches events: the callbacks registered when the emit starts, skipping the ones removed in the meantime, e.g. by `off()` or by `once()` in a concurrent emit. Callbacks added during an emit are called from the next emit on, unlike 3.2, and callbacks removing themselves or others, including `once()` callbacks, no longer make the emit skip the callbacks after them (#210).

### Fixes

- **admin:** Clicking Create while an item is still loading no longer shows that item in the create form.
- **admin:** Leaving an unsaved create form for an existing item loads that item instead of keeping the empty one.
- **admin:** Forms nested in views without resources provide the view's data as `rootItem` and `parentItem`.
- **admin:** Components placed directly in views without resources provide the view's data as `rootItem`, also to the validation rules and `exclude` / `process` callbacks of nested schemas (#193).
- **admin:** The children of tree objects can be edited: their edit links lead to their forms (#189).
- **admin:** Closed children of a tree list's root reopen when a form below them is opened, like deeper levels (#197).
- **admin:** After logging out and in again, nested forms get their routes again (#187).
- **admin:** Forms with tabs keep their selected tab while the forms of their list or tree items are open, and when returning from them (#192).
- **admin:** Only the form of the last route follows the tab in the route's hash, which fixes an endless loop with tabbed forms of tree items in tabbed forms (#211).
- **admin:** Reloading the page on the form of a list or tree item in a tab no longer shows a blank parent form.
- **admin:** Applying the form of a tree item keeps the item's children instead of deleting them.
- **admin:** Tree lists that are the only component of a view get edit links that match their routes.
- **admin:** Tree lists render without a route component, e.g. in dialogs.
- **admin:** Tree items show the keyboard focus ring, also when selected.
- **server:** `'commit'` listeners of request transactions run after the commit: errors in them still fail the request, after the data is committed, but no longer trigger the `'rollback'` events. Transactions that handlers roll back themselves without an error emit `'rollback'` instead of `'commit'`, so that e.g. imported asset files are cleaned up (#209).
- **server:** `member.get` overrides receive the same `this` for `from: 'member'` parameters and `$owner` checks as for routed requests.
- **server:** One-to-one relation controllers without `member.get` overrides support `$owner` checks and pass the related model to `from: 'member'` parameters. On empty relations, the actions that resolve the member (`$owner` checks, `from: 'member'` parameters) answer 404, like their member routes (#194).

### Restored behaviour of 3.2.7

3.3 and 3.4 changed some behaviour that apps may rely on. 3.5.0 restores it; changes are planned for 4.0:

- **server:** The `color` type accepts any string again. 3.3 only accepted hex colors and color keywords.
- **server:** Collection `PATCH` / `PUT` requests and array `patchAndFetch()` / `updateAndFetch()` insert root models without ids again. 3.3.1 skipped them. Note that this doesn't check `post` permissions. Related models are no longer inserted, see above (#206).
- **admin:** Separate emits of the same event don't wait for each other again. 3.4.0 queued them, which made a handler that awaits an emit of its own event hang. See above for the callbacks called by each emit (#210).

### Behaviour changes of 3.3 and 3.4 that stay

- **admin:** Errors in `load` handlers are shown as notifications instead of only being logged.
- **admin:** Relative download URLs like `files/1` resolve against the API, with its authentication.
- **admin:** The `upload` property of files in upload values is `{ id, success }` instead of the upload object.
- **server:** `from: 'member'` parameters and `$owner` checks use `member.get` overrides. Overrides should pass `modify` on to `super.get()`, otherwise locks and scopes are lost. See the new section in `docs/guide/server/controllers.md` (#188).

### API and docs

- **server:** New overridable controller methods: `handleRequestAuthorization()` authorizes requests beyond their own `authorize` setting, `authorizeMember()` authorizes a member like its `get` or `patch` action, and `getActionAuthorize()` returns an action's `authorize` setting. The `id` of `fetchMember()` is optional: one-to-one relation controllers then fetch their related model.
- **ui:** A `focus-ring` SASS mixin for keyboard focus, with a color option.
- **docs:** `docs/guide/server/controllers.md` describes the authorization of relation requests, `member.get` overrides including their `this` in one-to-one relations, and the members of one-to-one relations and their 404s.

### Internal

- The coverage thresholds are enforced in CI.
- Development uses objection 3.5.0; the peer dependency stays `^3.3.0`.
- Tests cover known bugs of nested forms, routing and options.

## 3.4.0 (2026-10-09)

### Behavior changes

- **server:** Unrelating an empty one-to-one relation (`DELETE` on a `belongsTo` relation without a related row) now responds with 404, like `hasOne` relations do, instead of `{ count: 1 }`.
- **admin:** Applying the link dialog of `markup` fields without a URL now removes the link.

### Features

- **admin:** `nodes.heading: true` enables all six heading levels in `markup` fields, both in the editor and in its buttons.

### Fixes

- **server:** Boolean JSON schemas (`true` / `false`) are returned unconverted, cached definitions are only merged when there are any, and combining formats no longer adds an empty format to `allOf`.
- **server:** With `allowedImports`, importing files without a URL (from storages without `url`) is rejected instead of throwing.
- **admin:** Forms nested in views find their data in views without resources, and in views with several components.
- **admin:** Navigating from an item to the create route of the same form sets up a new item instead of keeping the loaded one.
- **admin:** Async events emitted to callbacks registered with `once()` reach all callbacks.
- **admin:** Pasting several paragraphs, lists or quotes into single-line `markup` fields inserts them as one line with breaks.
- **admin:** Request errors without a message are reported without details, and invalid views or menu items throw a clear error.

### Internal

- Test coverage is at 99.9% of lines and 99% of branches; Dito's own tests no longer depend on the e2e tests of applications.
- Code that is unreachable through Dito's own control flow is removed.

## 3.3.1 (2026-10-09)

Requires Objection.js **3.3.0**, which now handles mixed graph algorithms and cyclic `#ref` graphs itself.

### Upgrade notes

- **Objection.js 3.3.0** is now the minimum (peer `^3.3.0`), and **knex** `^3.3.0` (the peer was `>=3.0.1` without an upper bound).
- **`cyclic` option deprecated:** Objection.js now resolves cyclic `#ref` references in `insertGraph()` / `upsertGraph()` itself, so the `cyclic` option of the `*DitoGraph*()` methods is no longer needed. It's still accepted with a deprecation warning and will be removed in 4.0. Cycles need a nullable or deferrable foreign key; cycles made only of property references (`#ref{…}`) are rejected.
- **`patchById()` / `updateById()`** now come from Objection.js. Passing `undefined` as id throws.
- **`@aws-sdk/client-s3`** is now an optional peer of `@ditojs/server`, only needed for S3 storage; `@aws-sdk/lib-storage` is no longer a peer (multer-s3 depends on it itself).

### Fixes

- **server:** Queries that mix `withGraphJoined()` and `withGraphFetched()` no longer fail (regression in 3.3.0 with Objection.js 3.2.0). `withGraph()` and the scopes applied to the graph now use Objection.js's algorithm-agnostic `withGraph()` and `isJoinChildQuery()`.
- **server:** Array `patchAndFetch()` / `updateAndFetch()` no longer insert related models (a misspelled `noInsert` option).
- **server:** `#unrelate` and `#delete` markers of Objection.js now work on related models in the `*DitoGraph*()` methods.
- **types:** The server types are aligned with Objection.js 3.3, including result narrowing of `withGraph()`.

### Internal

- Dito's own workaround for cyclic `#ref` graphs is removed.
- All packages are now released together, to keep their versions in sync.

## 3.3.0 (2026-10-09)

Changes since v3.2.7. No public API was removed: these are fixes, security hardening and accessibility work, with a few behaviour changes that apps may need to act on, listed under _Upgrade notes_.

> **Known issue:** with Objection.js 3.2.0, queries that mix `withGraphJoined()` and `withGraphFetched()` fail. This is fixed in **v3.3.1**, which requires Objection.js 3.3.0. Please upgrade to v3.3.1.

### Upgrade notes

### Dependencies

- **`@floating-ui/dom` is a new peer dependency of `@ditojs/admin`** (a
  required peer of `@tiptap/vue-3`). Add it to the app:
  `pnpm add @floating-ui/dom`.
- **`type-fest` is now a regular dependency of `@ditojs/admin`**, as only its
  type declarations use it. Apps that only installed it to satisfy the peer
  can remove it.
- `@tiptap/extension-text-style` is no longer a peer of the admin; remove it
  unless the app uses it itself.
- **`vue` is now a peer dependency of `@ditojs/ui`**, so its dist no longer
  bundles a second Vue runtime. Apps already provide `vue`; nothing to do
  unless `@ditojs/ui` is used without it.
- The admin's UMD / `require()` build now exposes `{ DitoAdmin, default }`
  instead of the class itself; read `.DitoAdmin` or `.default` from it. ESM
  imports are unchanged, and `import { DitoAdmin }` now works too.
- Library builds of `@ditojs/build` keep subpaths of dependencies external
  (e.g. `@tiptap/pm/*`, `@vueuse/integrations/*`); apps must provide these
  packages instead of relying on inlined copies. CSS subpaths are still
  bundled.

### Admin: notifications, labels and dialogs

- **`notify()` escapes `text` and `title`.** Markup in `text` now shows as
  literal tags (a dev warning points to it). Pass formatted text through the
  new `html` option instead, and escape any data in it with `escapeHtml()`:
  `notify({ type: 'info', html: '<b>Saved</b> ' + escapeHtml(name) })`.
  `text` and `html` are mutually exclusive in the types.
- **Item labels escape item data.** `getItemLabel()` escapes the item's
  string values; HTML returned by developer `render()` / `itemLabel()`
  callbacks is still rendered as HTML. Apps that stored markup in item fields
  to style labels must render it through `itemLabel()` instead.
  `itemLabel()` callbacks return HTML, so they must escape the values they
  insert with `escapeHtml()`. `DitoContext` gains `itemLabelText`, the
  plain-text form of the HTML `itemLabel`; form `aria-label`s use this text.
- **Confirmations are admin dialogs instead of native `window.confirm()`**
  (delete, remove, leave with unsaved changes, remove file). E2E suites that
  answer native dialogs (`page.on('dialog')`) must click the dialog's buttons
  instead: `Cancel`, or the submit button named after the verb, e.g.
  `Delete`. The clipboard reports errors through notifications instead of
  `alert()`.
- **A `beforeunload` prompt shows when a form or view has unsaved changes.**
  E2E suites that reload or navigate away from dirty forms may need to accept
  the native `beforeunload` dialog, or save / discard first.
- **Plain select values whose option disappeared are kept** and shown as
  "(unavailable)", instead of being cleared silently. Apps relying on the
  value being dropped must clear it themselves, e.g. in `onChange` of the
  field the options depend on.
- Color fields emit `change` only once the user's edit is done, and no longer
  for values changed by code. `onChange` handlers that relied on programmatic
  changes must react to the source of the change instead.
- Deleting items from a list with its own `resource` no longer marks the form
  dirty (the server already applied the change); `change` is still emitted.
- Validation errors are rendered in flow below the field (an alert list
  linked via `aria-describedby`) instead of in a tippy tooltip, so forms with
  errors are taller. Inputs receive the focus instead of their wrappers.
- Schema handlers in the `onX` form are now wired to native DOM events like
  `events: { x }` already was. Unknown validator names, schema members that
  override component members and unsupported `emitEvent()` options now log
  warnings.

### Admin: deprecations

- **`setLoading()`** on resources and views and **`DitoRoot.registerLoading()`**
  are deprecated; they forward to the new loading trackers
  (`loadingTracker.begin()` / `.track()`). `isLoading` is now read-only and
  only declared on resource components, views and the root.
- **`$pulldown-*` SCSS variables** (`$pulldown-radius`, `$pulldown-padding*`)
  are deprecated until 4.0; the pulldown no longer uses them.
- `options.groupBy` (the unused type in the declarations) is deprecated; use
  the schema's `groupBy`, now also supported by radio and checkboxes.

### Admin / UI: removed and renamed CSS classes

Apps that style or select these classes (including e2e locators) must update:

- `.dito-pulldown`, `.dito-pulldown--open`, `.dito-pulldown__item`,
  `.dito-pulldown__item--disabled`: the create button and account menu use
  ui's `DitoMenuButton` (`.dito-menu-button__menu`, `__item`,
  `__item--disabled`).
- The tippy `error` theme (`[data-theme~='error']`): error tips are gone,
  see above.
- `.dito-label--active`: replaced by `:focus-visible`.
- `.dito-page--width-60` / `--width-80`, `.dito-sidebar--width-60` /
  `--width-99`: breakpoints use container queries now.
- `.dito-drop-target`: now `.dito-upload--drop-target` on the upload.
- `.dito-date-time-picker__inner` (and its `--focus` modifier).
- Dead selectors that never matched were fixed: `.dito-switch-label` →
  `.dito-switch__label`, `.dito-upload-footer` → `.dito-upload__footer`.
- Markup changes: calendar controls and the login link are `<button>`s
  instead of `<a>`s; drag handles are focusable `DitoDragHandle`s; the
  calendar grid has rows (`.dito-calendar__week`, `.dito-calendar__item`);
  tree items render
  `DitoEditButtons` instead of inline buttons; date and time pickers render
  through `DitoPickerInput`.

### Server

- **Related models are validated fully also under models with
  `$initialize()`.** Relations are now parsed and initialized with the parent's
  options before its `$initialize()`, so `{ id }` references in graphs are
  validated as full models and fail on required fields. Link by foreign key
  (`authorId: 1`) or use `#ref` / `relate: true` instead of `{ id }` stubs.
- `new Model(json)` no longer validates, as its comment always promised;
  call `Model.fromJson()` to validate.
- **Not-found errors include the model id**:
  `'Item' model with id 12 not found`. Adjust tests matching the message.
- **`DatabaseError.cause` points at the driver's native error**
  (`error.nativeError`) instead of the wrapped Objection error. Formatted
  errors keep their stack.
- `NotImplementedError` responds with 501 instead of 404.
  `AuthenticationError` carries passport's failure status.
- `type: 'color'` validates through the new `color` format, as a hex color
  (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`) or a color keyword (it accepted any
  string). Stored values such as
  `'rgb(…)'`, `'ff0000'` (no `#`) or `''` now fail validation on updates;
  migrate the data or use another type / format for these fields.
- Collection `PATCH` / `PUT` with a single object instead of an array returns
  400 (`BodyValidation`).
- Scoped deletes only delete the models of the requested scope; users excluded
  by the session scope are logged out.
- Invalid date strings in filters are left to the format check (400) instead
  of being parsed.
- `from: 'member'` parameters and `$owner` checks go through
  `member.get` again, so app overrides of `member.get` apply. Overrides receive
  `(ctx, modify, { query, forUpdate })` and should pass these on, e.g. to the
  new `fetchMember()`.
- Asset steps (`handleAddedAndRemovedAssets()` etc.) run through the
  Application methods again on model writes, so app overrides apply. All asset
  methods return arrays, also without an `Asset` model.
- Actions are routed by the HTTP methods Node.js supports
  (`http.METHODS`); other method names throw at setup.
- Sessions serialize users by `$id()`; `$is()` compares by `$id()`.
- `AdminController.getPath(name)` is deprecated; use `resolveConfigPath(name)`.

### Type declarations

- Admin: `DitoContext.user` and `parentItemDataPath` are nullable, so
  callbacks under strict TypeScript must handle `null`; new
  `DitoContext.itemLabelText`; `notify()` takes `text` or `html`;
  `rootComponent` is `DitoRootInstance`;
  `setLoading()` / `isLoading` moved to resource, view and root interfaces;
  panel schemas mapped in `SchemaByType`; `DateSchema.dateFormat` marked
  deprecated (no effect).
- Server: graph and fetch methods return `SingleQueryBuilder` or
  `ArrayQueryBuilder` depending on the input; `allowScope()`,
  `clearAllowScope()`, `allowFilter()` and `omit()` return the builder (they
  are now chainable at runtime too); `filterGraph()`, `populateGraph()` and
  `fromJson()` are typed by model class; asset methods return arrays without
  `undefined` / `null`; graph data accepts nullable relations and `#id` /
  `#ref`; new `fetchMember()` (with a `modify(query, trx)` callback),
  `relateAndFetch()`, `resolveModelClass()`, `resolveConfigPath()`. Code
  relying on the previous wider types may need narrowing or casts removed.

### Security

- Stored XSS through item labels: item values are escaped in labels of lists,
  objects, trees and the trail.
- Stored XSS through notifications: `title` and `text` are escaped; item
  labels and server error messages in form notifications go through `html`
  with escaped values.

### Fixes

### admin

- Compare route paths by whole segments (`/items/1` vs `/items/12`), for
  closing forms, active menu items and tree items.
- Validate unmounted fields before closing mutating forms.
- Don't take over user edits made while options load as clean changes.
- Run `compute()` when options resolve to `undefined`; forget options of
  removed components; don't mutate computed values when setting defaults.
- Stop waiting for pending loads after a timeout.
- Key computed values, options and item stores by data identity instead of
  list index; transfer uids by item id after saving.
- Data loads only abort the previous load; request callbacks are awaited.
- Buttons: running state, `error` handlers receiving the error, notifications
  per context.
- Don't cache failed requests; key resource requests by URL.
- `showDialog()` rejects when its components fail to set up.
- `notifications.destroyAll()` works.
- Ignore malformed filter entries in the query; show server errors of list
  filters at their fields.
- `new DitoAdmin(el, { views })` falls back to the global `dito` object.
- `schema.data()` receives a context.
- Dialogs: only close `clickToClose` dialogs on overlay clicks; Escape honours
  cancel buttons; label dialogs with `settings.label`.
- Markup: TipTap 3 `autofocus` / `enableRules`, swapped sub- / superscript,
  pending edits written before destroy, no `<p>null</p>`.
- Multiselect: added tags no longer leak into shared options and emit
  `change`; stored tags show without options.
- Checkboxes keep `0` and `false` values.
- Uploads: rows keyed by file, download responses checked, API headers and
  credentials sent with uploads and downloads, live upload status, `video/mp4`.
  Relative download URLs (`files/1`) now resolve against the API URL, for
  links and downloads alike; absolute and root-relative URLs are used as is.
- Code editor calls `onInput`; slider number input labelled.
- `decimals: 0` in the decimals validator; clear errors on empty validation
  results.
- Resolve items of named sub-menus.
- Temporary ids of unrelated sources removed on the clipboard.
- Select the default tab once the item has loaded, keeping a user-selected
  tab; focus tabs by key.
- Only open tree items along existing edit paths.
- Section labels render in flow; panels of components show in tabs, and
  validation errors in them select their tab.
- `isApiUrl()` requires a boundary; store defaults aren't written in getters;
  `defaultMultiple`, `defaultWidth`, `getSourceType` merged through
  `extends`.
- Buttons inside forms no longer submit them (`type="button"`).
- Dead and leaking CSS selectors fixed; edit buttons of tree items stay
  compact.
- The `cache: 'global'` load cache is cleared on logout and user change.

### ui

- Triggers close with Escape and clean up their listeners; positioning stops
  when hidden or unmounted.
- Pagination: don't submit forms, clamp the page to 1.
- Switch with a single custom label sized correctly.
- Input `size` binding restored.
- Date stepping clamps the day; spaces aren't parsed as digits; custom date
  format functions applied in `DitoDateTimePicker`; disabled dates and times
  are never committed.
- Focused fields keep their error border.
- Calendar resets the time to 00:00 after the date was cleared.
- Time inputs let Cmd / Ctrl / Alt shortcuts through.

### server

- Query parameters: range separator, nulls order error message.
- Validator: `_`-prefixed keywords and formats resolved; `instanceof`
  accepts constructors; self-referencing and `additionalProperties` schemas
  converted; failed conversions not cached.
- Controllers: member lookups with named parameters, per-request loggers,
  `ModelController` model class lookup.
- Graphs: parseable `relation(mod) as alias` expressions; only relatable
  models reduced to references; plain graph data filtered and populated;
  `relate: true` in collection graphs; relates through non-owned relations;
  `Location` header of related models.
- `clone()` keeps all scopes; `upsertGraph()` child queries keep the default
  scope.
- Relations loaded through `fetchGraph()`, including properties of relations.
- Streamed response logging and connect middleware (`next()`, errors, mount
  paths).
- Storages: empty uploads, mime-type detection.
- Silent env restore, migration errors, JSON seeds.
- UUID / hyphenated ids in sessions; `AssetMixin` calls `super.$parseJson()`;
  rollback warning about modified asset files.

### build

- Externalize dependency subpaths in library builds; UMD globals derived from
  module ids.
- Base64-encode raw bytes of non-svg data URIs.
- New `dist:check` script, also run in CI, checks built bundles for
  undeclared or bundled dependencies.
- Test harnesses are no longer published with admin and ui.

### utils

- `deprecate()` test made independent of test order (no runtime change).

### Improvements

- Keyboard accessibility: tabs (arrow keys, Home / End, Enter / Space),
  menus and create button, date and time pickers (calendar grid with arrow
  keys), drag handles (Alt+ArrowUp / Down, also inlined items), editor resize
  handles, tree edit buttons on focus, focus rings via `:focus-visible`.
- New `DitoMenuButton` in `@ditojs/ui`, replacing the mouse-only pulldowns of
  the create button and account menu; `DitoTrigger` gains click toggle,
  `open()` / `close()` / `toggle()` and `matchTargetWidth`.
- `DitoButton` supports verbs, link rendering and disabled links; buttons
  across the admin render through it.
- Menus and trails use real links (modifier-clicks open new tabs); sub-menus
  open on hover and focus.
- Validation errors are announced to assistive tech; aria fixes in trail and
  table head.
- Radio and checkboxes support `groupBy`, `editable` and `multiple: false`.
- New type option `rendersOwnLabel`.
- `addEvents()` in ui supports abort signals.
- Container queries for breakpoints instead of JS width measurement.
- Upload drop targets tracked reactively.

### Internal

- Tests: Vitest coverage (`pnpm coverage`), component tests in happy-dom
  mounting the real admin, unit tests across admin, ui, server, utils and
  build; line coverage now ~96%. Known bugs marked with `test.fails()`.
- Screenshot tests of all admin components and states in the Playwright
  Docker image (`pnpm -C tests screenshots`).
- Refactors behind unchanged APIs: `Session`, `ViewRegistry`,
  `LoadingTracker`, `ItemStores`, `ListQuery`, `FileDropTargets` and clipboard
  state as plain modules; `LoadingMixin` and `PulldownMixin` removed;
  `AssetManager` and shared handler parsing / `ParameterValidator` on the
  server; shared components `DitoSourceItem`, `DitoDragHandle`,
  `DitoInputAffixes`, `DitoResizeHandle`, `DitoPickerInput`, `DitoTimePanel`.
- DOM handlers removed via abort signals; release docs in the README.
