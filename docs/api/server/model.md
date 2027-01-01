# `class` Model

> This page describes `@ditojs/objection`. For apps on Drizzle, see
> [Defining Models](../../../packages/drizzle/README.md#defining-models).

```js
import { Model } from '@ditojs/objection'
```

`Model` extends [Objection.js' `Model`](https://vincit.github.io/objection.js/api/model/)
and replaces its `tableName`, `jsonSchema` and `relationMappings` with
declarative definitions: [`properties`](#static-properties),
[`relations`](#static-relations),
[`schema`](#static-schema), [`hooks`](#static-hooks),
[`assets`](#static-assets) and [`options`](#static-options). Definitions are
inherited: each one is merged from the base class to the subclass, see
[`definition`](#static-definition). [`shapes`](#static-shapes) are not
merged.

Queries use Dito.js' [`QueryBuilder`](query-builder.md). Everything not listed
here is inherited from Objection.js. [Models](../../guide/server/models.md)
explains how to define them.

## Definitions

### `static` properties

```js
static properties = {
  [name]: ModelProperty
}
```

The model's properties as [schemas](validation.md#schemas), extended by these keywords. The `id`
property (`type: 'integer', primary: true`), the foreign keys of relations, and
Objection's `#id` / `#ref` properties are added automatically.

| Key            | Type                | Description                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`         | `SchemaType`        | `'string'`, `'text'`, `'number'`, `'integer'`, `'boolean'`, `'object'`, `'array'`, `'null'`, `'date'`, `'datetime'`, `'timestamp'`, `'color'` (hex colors: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), `'password'` (a string that the admin leaves out until it changes), `'buffer'` (a Node.js `Buffer`), `'asset'` (an [asset file](storage.md#assetfileobject)), or the name of a model, validated as that model's data. |
| `required`     | `boolean`           | Requires a non-empty value: neither `null`, `undefined` nor `''`.                                                                                                                                                                                                                                                                                                                                                          |
| `default`      | `any`               | The default value. `'now()'` is only used by migrations, not by validation.                                                                                                                                                                                                                                                                                                                                                |
| `nullable`     | `boolean`           | Allows `null`, and makes the column nullable in migrations.                                                                                                                                                                                                                                                                                                                                                                |
| `primary`      | `boolean`           | Marks the primary key. Several primary properties form a composite key.                                                                                                                                                                                                                                                                                                                                                    |
| `foreign`      | `boolean`           | Marks a foreign key; migrations add a reference to the related table.                                                                                                                                                                                                                                                                                                                                                      |
| `version`      | `boolean`           | Marks the property that holds the model's version, a `timestamp` or an `integer`. Every update writes the next version, and saves of records that changed since they were loaded fail, see [Stale saves](../../guide/server/controllers.md#stale-saves).                                                                                                                                                                   |
| `index`        | `boolean`           | Adds an index in migrations.                                                                                                                                                                                                                                                                                                                                                                                               |
| `unique`       | `boolean \| string` | Adds a unique constraint in migrations. Properties with the same string share one constraint.                                                                                                                                                                                                                                                                                                                              |
| `unsigned`     | `boolean`           | Makes an integer column unsigned in migrations.                                                                                                                                                                                                                                                                                                                                                                            |
| `computed`     | `boolean`           | A value that has no column, set by a getter or a `select … as`. Removed before writing to the database.                                                                                                                                                                                                                                                                                                                    |
| `hidden`       | `boolean`           | Removed when converting to JSON, e.g. for secrets.                                                                                                                                                                                                                                                                                                                                                                         |
| `specificType` | `string`            | A database-specific column type for migrations.                                                                                                                                                                                                                                                                                                                                                                            |

The keywords of [model validation](validation.md#schemas), e.g. `validate`,
`variants`, `range` and `decimals`, are available as well.

```js
static properties = {
  title: { type: 'string', required: true },
  isbn: { type: 'string', unique: true },
  summary: { type: 'text' },
  price: { type: 'number', minimum: 0 },
  stock: { type: 'integer', unsigned: true, default: 0 },
  isAvailable: { type: 'boolean', default: false },
  publishedAt: { type: 'date', nullable: true }
}
```

### `static` relations

```js
static relations = {
  [name]: ModelRelation
}
```

The model's relations to other models, see
[Relations](../../guide/server/relations.md).

| Key            | Type                                                                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relation`     | `'belongsTo' \| 'hasOne' \| 'hasMany' \| 'manyToMany' \| 'hasOneThrough'` | The relation type.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `from`         | `string`                                                                  | `'Model.property'` on this side.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `to`           | `string`                                                                  | `'Model.property'` on the related side.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `through`      | `{ from, to, extra? }`                                                    | The join of `manyToMany` / `hasOneThrough`: `from` / `to` name the columns of a join table (`'BookGenre.bookId'`), or the properties of a join model, which is then used for the join. `extra` lists join columns to add to the related models. Omitted: a join table named after both models, `BookGenre` with `bookId` and `genreId` for `Book.id` → `Genre.id` (`book_genre` with `normalizeDbNames`); it needs no model of its own. See [Join models and tables](../../guide/server/relations.md#join-models-and-tables). |
| `inverse`      | `boolean`                                                                 | Marks the inverse side of a relation without `through`, so that it uses the same join table as the other side: `Genre.books` with `inverse: true` also uses `BookGenre`.                                                                                                                                                                                                                                                                                                                                                      |
| `modelClass`   | `string \| Class<Model>`                                                  | Overrides the related model taken from `to`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `filter`       | `(query) => void`                                                         | Objection.js' other name of `modify`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `modify`       | `(query) => void`                                                         | Modifies the relation's query.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `nullable`     | `boolean`                                                                 | Makes the automatically added foreign key of a `belongsTo` relation nullable.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `owner`        | `boolean`                                                                 | The relation owns its models: the graph methods insert and delete them instead of relating and unrelating.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `graphOptions` | `GraphRelationSettings`                                                   | Overrides the strict settings that the [graph methods](query-builder.md#graph-methods) generate for this relation, e.g. `{ removed: 'preserve' }`.                                                                                                                                                                                                                                                                                                                                                                            |

A relation whose `relation` is an Objection.js relation class and that has a
`join` is passed to Objection.js unchanged. Other keys are passed on to
Objection.js' relation mapping.

```js
static relations = {
  author: {
    relation: 'belongsTo',
    from: 'Book.authorId',
    to: 'Author.id'
  },
  chapters: {
    relation: 'hasMany',
    from: 'Book.id',
    to: 'Chapter.bookId',
    owner: true,
    modify: query => query.orderBy('position')
  },
  genres: {
    relation: 'manyToMany',
    from: 'Book.id',
    to: 'Genre.id'
  }
}
```

```js
export class Genre extends Model {
  static relations = {
    books: {
      relation: 'manyToMany',
      from: 'Genre.id',
      to: 'Book.id',
      inverse: true
    }
  }
}
```

### `static` schema

```js
static schema = { /* schema */ }
```

Additions to the model's schema, deep-merged into the schema built from
`properties`. Checks across properties go into
[`validate()`](#static-validate).

### `static` validate()

```js
static validate({ data, app, adapter, options }): ValidateResult
```

Checks the whole model's data, after its properties passed their own checks,
in every validation of the model, also of patches. It is called on the model
class, and receives and returns what [`validate`](validation.md#validate)
functions do.

```js
static validate({ data }) {
  return !data.isAvailable || data.stock > 0
}
```

### `static` hooks

```js
static hooks = {
  'before:find' | 'after:find' |
  'before:insert' | 'after:insert' |
  'before:update' | 'after:update' |
  'before:delete' | 'after:delete': (args) => any
}
```

Handlers of Objection.js' [static query
hooks](https://vincit.github.io/objection.js/api/model/static-methods.html#static-beforefind),
called with the model class as `this` and Objection's `StaticHookArguments`
(`items`, `inputItems`, `asFindQuery()`, `cancelQuery()`, `transaction`,
`context`, `relation`, `result`) plus `type`, the event name. Several
comma-separated events can share one key. The hooks of base classes run first;
a value returned by a handler replaces `result` for the following ones and the
query. `before:update` and `after:update` also run for patches.

```js
static hooks = {
  'before:insert, before:update'({ inputItems }) {
    for (const item of inputItems) {
      item.slug = item.title?.toLowerCase().replace(/\W+/g, '-')
    }
  }
}
```

### `static` assets

```js
static assets = {
  [dataPath]: { storage, readDimensions?, readColorProfile?, maxSize?, extensions? }
}
```

Properties that hold uploaded files (`AssetFile` objects, `type: 'asset'`), by
data path, `*` and `**` wildcards included. Each names the
[storage](storage.md) that keeps the files; `readDimensions` reads the width
and height of images and videos, and `readColorProfile` the color space of the
ICC profile that JPEG and PNG images embed, for uploads and for the files that
writes import, copy, create or replace, see
[File objects](../../guide/server/storages.md#file-objects). `maxSize`, in
bytes or as a string like `'10MB'`, limits the files that writes import from
the storage's `allowedImports` URLs or copy from other storages: larger files
fail the write with an [`AssetError`](errors.md). It also limits the uploads
of [`defineUploads()`](controllers.md#defineuploads).

`extensions` lists the allowed file extensions, as an array or a string
separated by commas, in any case and with or without a dot: `['jpg', 'png']` or
`'jpg, png'`. Unlike in the admin, regular expressions aren't supported, and an
empty list allows no files. Both the `name` and the `key` of a file need an
allowed extension. Uploads of other files answer 415 before they are stored.
Writes that add other files to the property, also files that they reuse from
other properties, import, copy or create, fail with an
[`AssetError`](errors.md). Files that the record already has in the property
stay valid. With `extensions`, files are stored with the `type` of their
extension, not the one that the client named. Files reused within a storage
aren't stored again and keep their `type`. The content of files isn't inspected.

A place in the data that several data paths reach belongs to the first of them,
with its storage and options, and counts once. With an asset model registered
(see [`AssetMixin`](#assetmixin)), files are imported, reference-counted and
released automatically, see [Adapter assets](adapter.md#assets).

```js
static properties = {
  cover: { type: 'asset', nullable: true },
  samplePages: { type: 'array', items: { type: 'asset' }, default: [] }
}

static assets = {
  cover: { storage: 'covers', readDimensions: true },
  samplePages: { storage: 'samplePages' }
}
```

### `static` options

```js
static options = { [name]: any }
```

Options that mixins read, merged like the other definitions.

### `static` shapes

```js
static shapes = {
  [name]: Shape | (() => Shape)
}
```

The [shapes](controllers.md#shapes) of the model by name. Wherever a shape of
the model is expected, its name finds it here, see
[Named shapes](../../guide/server/queries.md#named-shapes). Functions are
called each time their shape is used. Subclasses inherit `shapes` as any
static field, and replace all of them with their own: spread
`super.shapes` to keep them. Their type is `ModelShapes`.

### `static` definition

```js
const { properties, relations } = Book.definition
```

The merged definitions (`options`, `properties`, `relations`, `schema`,
`assets`, `hooks`) of the class and its base
classes, each computed on first access. Definitions can be static getters, which
are called with the subclass as `this`, e.g. for abstract base classes whose
relations name the subclass. A subclass that sets a definition to `null` keeps
the inherited one.

## Static properties

| Name                       | Type                  | Description                                                                                       |
| -------------------------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| `app`                      | `Application`         | The application the model is added to.                                                            |
| `adapter`                  | `ObjectionAdapter`    | The [adapter](adapter.md) the model is added to.                                                  |
| `isInitialized`            | `boolean`             | Whether the adapter has initialized the model.                                                    |
| `QueryBuilder`             | `Class<QueryBuilder>` | Dito.js' [`QueryBuilder`](query-builder.md), used by all queries of the model.                    |
| `tableName`                | `string`              | The class name without a `Model` suffix (`BookModel` → `Book`).                                   |
| `idColumn`                 | `string \| string[]`  | The `primary` properties, else `'id'`.                                                            |
| `jsonSchema`               | `object`              | The schema built from the definitions: `properties` and `schema` merged into one object schema.   |
| `relationMappings`         | `object`              | The Objection.js relation mappings built from `relations`.                                        |
| `jsonAttributes`           | `string[]`            | Properties of type `object` / `array` that aren't computed and have no `specificType`.            |
| `booleanAttributes`        | `string[]`            | Boolean properties, converted from and to integers on SQLite.                                     |
| `dateAttributes`           | `string[]`            | `date` properties, stored and returned as plain dates (`'2026-05-14'`), parsed as local midnight. |
| `datetimeAttributes`       | `string[]`            | `datetime` and `timestamp` properties.                                                            |
| `computedAttributes`       | `string[]`            | Computed properties. `virtualAttributes` returns the same.                                        |
| `hiddenAttributes`         | `string[]`            | Hidden properties.                                                                                |
| `versionProperty`          | `string \| null`      | The property with `version: true`, or `null`.                                                     |
| `cloneObjectAttributes`    | `boolean`             | Objection.js option, `false`.                                                                     |
| `pickJsonSchemaProperties` | `boolean`             | Objection.js option, `true`: only schema properties are written to the database.                  |
| `useLimitInFirst`          | `boolean`             | Objection.js option, `true`.                                                                      |

## Constructor

```js
const book = new Book({ title: 'Dune' })
```

A short-cut for `Book.fromJson(json, { skipValidation: true })`: sets the data
without validating it.

## Static methods

### `static` query()

```js
const query = Book.query(trx?)
```

Creates a [`QueryBuilder`](query-builder.md). Errors are converted to
[`ResponseError`](errors.md)s, database errors through
[`adapter.createDatabaseError()`](adapter.md#createdatabaseerror). Returns
[`QueryBuilder`](query-builder.md).

### `static` relatedQuery()

```js
const query = Book.relatedQuery('chapters', trx?)
```

Objection.js' `relatedQuery()`, aliased to the relation's name. Name the owners
with `for()`, or use it as a subquery. Returns
[`QueryBuilder`](query-builder.md).

### Query short-cuts

```js
const books = await Book.where('authorId', 1).find({ where: { isArchived: false } })
const book = await Book.findById(1)
```

These query builder methods are available on the class as short-cuts for
`Model.query().method()`: `first`, `find`, `findOne`, `findById`,
`withGraph`, `withGraphFetched`, `withGraphJoined`, `clearWithGraph`,
`clear`, `select`, `insert`,
`upsert`, `update`, `patch`, `delete`, `updateById`, `patchById`,
`deleteById`, `truncate`, `insertAndFetch`, `upsertAndFetch`,
`updateAndFetch`, `patchAndFetch`, `updateAndFetchById`,
`patchAndFetchById`, all [graph methods](query-builder.md#graph-methods),
the `where…` methods
(`where`, `whereNot`, `whereRaw`, `whereWrapped`, `whereExists`,
`whereNotExists`, `whereIn`, `whereNotIn`, `whereNull`, `whereNotNull`,
`whereBetween`, `whereNotBetween`, `whereColumn`, `whereNotColumn`,
`whereComposite`, `whereInComposite`, `whereNotInComposite`, `whereJson…`)
and the `having…` methods.

### `static` count()

```js
const count = await Book.count()
```

Counts the rows, with the arguments of
[`count()`](https://vincit.github.io/objection.js/api/query-builder/other-methods.html#count).
Returns `Promise<number>`.

### `static` deleteExpiredRecords()

```js
export class Visit extends Model {
  // Keep visits for 30 days:
  static async deleteExpiredRecords() {
    const date = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    await this.query().where('createdAt', '<', date).delete()
  }
}
```

Deletes the model's expired records. Does nothing on `Model`; `SessionMixin`
deletes expired sessions and `AssetMixin` releases unused assets.
[`adapter.deleteExpiredRecords()`](adapter.md#deleteexpiredrecords) calls it on
every model, every hour by default. Returns `Promise<void>`. _Hook._

### `static` fromJson()

```js
const book = Book.fromJson(json, options?)
const book = await Book.fromJson(json, { async: true })
```

Objection.js' `fromJson()`. With `async: true`, async `validate()` functions
run too, and a promise is returned.

#### Parameters

| Name      | Type           | Description                                                                                |
| --------- | -------------- | ------------------------------------------------------------------------------------------ |
| `json`    | `object`       | The data.                                                                                  |
| `options` | `ModelOptions` | Objection.js' model options, plus `async`, `graph` (validate relations too) and `mutable`. |

Returns `Model | Promise<Model>`.

### `static` transaction()

```js
const trx = await Book.transaction()
const result = await Book.transaction(async trx => { … })
const result = await Book.transaction(trx, async trx => { … })
```

Without arguments, starts a transaction. With a handler, runs it in a new
transaction, or in `trx` if given (`null` creates a new one). Returns
`Promise<Transaction>`, or `Promise` of the handler's result.

### `static` getReference()

```js
const ref = Book.getReference(1)
const ref = Book.getReference(book, ['title'])
```

Creates an instance holding only the identifiers of a model, or of id values (an
array for composite keys), plus `includeProperties`. Throws if the number of ids
doesn't match the id properties. Returns `Model`.

### `static` isReference()

```js
Book.isReference({ id: 1 }) // true
Book.isReference({ id: 1, title: 'Dune' }) // false
```

Returns whether the data holds nothing but the id properties, or only a `#ref`.

### `static` getProperty()

```js
const property = Book.getProperty('title')
```

Returns a property's definition, with a function resolved to the schema it
returns, and a missing `type` filled in by
[`getImpliedType()`](validation.md#convertschema). Returns
`ModelProperty | null`.

### `static` getAttributes()

```js
const names = Book.getAttributes(property => property.type === 'string')
```

Returns `string[]`: the names of the properties the callback returns truthy for.

### `static` getRelatedRelations()

```js
const relations = Author.getRelatedRelations()
```

Returns `Relation[]`: the relations of other models that point to this model.

### `static` getPropertyOrRelationAtDataPath()

```js
const { property, relation, dataPath, nestedDataPath, expression } =
  Book.getPropertyOrRelationAtDataPath('chapters/*/title')
```

Resolves a data path (a string or an array of tokens) through the model's
relations to the first property, relation or root wildcard it reaches. Array
wildcards (`*`) are allowed after many-relations; `**` after a relation throws
a `ModelError`.

#### Return value

| Key              | Type                    | Description                                         |
| ---------------- | ----------------------- | --------------------------------------------------- |
| `property`       | `ModelProperty \| null` | The property reached.                               |
| `relation`       | `Relation \| null`      | The last relation passed.                           |
| `wildcard`       | `'*' \| '**' \| null`   | A root wildcard.                                    |
| `dataPath`       | `string \| null`        | The matched part of the path.                       |
| `nestedDataPath` | `string \| null`        | The rest, inside the property's JSON.               |
| `name`           | `string`                | The property or relation name, `'*'` for wildcards. |
| `expression`     | `string \| null`        | A relation expression that loads the data path.     |

### `static` filterGraph()

```js
const filtered = Book.filterGraph(graph, '[author, chapters]')
```

Removes the relations from a model graph that the relation expression doesn't
include. Returns `Model | Model[]`.

### `static` populateGraph()

```js
const book = await Book.populateGraph(graph, '[author, genres]', trx?)
```

Replaces the references in a model graph (models holding only ids) along the
relation expression with the models loaded from the database. Returns
`Promise<Model | Model[] | null>`.

### `static` on() / off() / once() / emit()

```js
Book.on('after:insert', ({ result }) => { … })
```

The model class is an asynchronous event emitter, see the
[event methods](application.md#event-methods) of the application;
[`hooks`](#static-hooks) are its listeners. `emit()` resolves to the listeners'
results.

### `static` getDialect() / isPostgreSQL() / isMySQL() / isSQLite() / isMsSQL()

```js
if (Book.isPostgreSQL()) { … }
```

The dialect of the model's Knex client. Returns `string | null` / `boolean`.

## Lifecycle hooks

### `static` configure()

```js
static configure(adapter)
```

Called by [`adapter.addModels()`](adapter.md#addmodels): binds the model to
the adapter and its Knex instance, registers the hooks and asset handling, and
the relation accessors. `Model.app` is set when the adapter is passed to
`new Application({ adapters })`.

### `static` setup()

```js
static setup()
```

Called once by [`adapter.setupModels()`](adapter.md#setupmodels), before
`initialize()`. Internal: dito's mixins override it, e.g.
[`UserMixin`](#usermixin) defines its password property here, and call
`super.setup()`. Apps override [`initialize()`](#static-initialize)
instead, which needs no `super`.

### `static` initialize()

```js
static async initialize()
```

Called once by [`adapter.setupModels()`](adapter.md#setupmodels), after
`setup()`, and awaited. For asynchronous setup; no need to call
`super.initialize()`. _Hook._

```js
export class Genre extends Model {
  static async initialize() {
    this.names = (await this.query().select('name')).map(it => it.name)
  }
}
```

### `static` before…() / after…()

```js
static async beforeInsert(args)
```

`beforeFind()`, `afterFind()`, `beforeInsert()`, `afterInsert()`,
`beforeUpdate()`, `afterUpdate()`, `beforeDelete()` and `afterDelete()` are
Objection.js' static hooks, which emit the [`hooks`](#static-hooks) of the same
name. Prefer `hooks`; when overriding these, call `super` to keep them. _Hook._

### `static` createNotFoundError()

```js
static createNotFoundError(ctx, error?)
```

Creates the [`NotFoundError`](errors.md) of `findById()`, `…ById()` and
`throwIfNotFound()`, reporting the id when known. _Hook._

### `static` createValidationError()

```js
static createValidationError({ type, message, errors, issues, options, json })
```

Creates the errors of relation expressions (`RelationError`) and invalid
graphs (`GraphError`), and with `type: 'ModelValidation'` and Zod's `issues`
the error of [`createValidationError()`](controllers.md#createvalidationerror)
of model validation. It prefixes the paths of the issues with the data path of
nested models in `options.dataPath`, and holds the validated data in
`data.json` when `log.errors.json` of the adapter is set. _Hook._

### `static` propertyNameToColumnName() / columnNameToPropertyName()

```js
static propertyNameToColumnName(propertyName)
static columnNameToPropertyName(columnName)
```

Return their argument: name conversion happens in Knex, see
`knex.normalizeDbNames` in the
[options of the adapter](adapter.md#options).

## Instance properties

| Name   | Type          | Description                    |
| ------ | ------------- | ------------------------------ |
| `$app` | `Application` | The model class's application. |

### Relation accessors

```js
const chapters = await book.$chapters.query().where('position', '<', 3)
const first = await book.$chapters.where('position', 1) // Query short-cut
await book.$author.load() // Sets `book.author`
// On the class, `for()` names the owners, like Objection's `relatedQuery()`:
const all = await Book.$chapters.query().for([1, 2])
```

Each relation `name` adds a `$name` accessor to the class and its instances,
with:

| Member           | Description                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `query(trx?)`    | `Model.relatedQuery(name)` on the class, `model.$relatedQuery(name)` on instances.           |
| `load(…)`        | `Model.fetchGraph(models, name, …)` on the class, `model.$fetchGraph(name, …)` on instances. |
| `joinModelClass` | The join model class of `through` relations, with the query short-cuts.                      |
| query short-cuts | The methods of [Query short-cuts](#query-short-cuts), on the related query.                  |

Defining a property `$name` that clashes with an accessor throws a
`RelationError`.

## Instance methods

### $initialize()

```js
$initialize()
```

Called by `$setJson()`, e.g. through `fromJson()`, after the data is set and
before it's validated, e.g. to derive values. Not called for patches and
references. _Hook._

```js
export class Book extends Model {
  $initialize() {
    this.slug ??= this.title?.toLowerCase().replace(/\W+/g, '-')
  }
}
```

### $is()

```js
book.$is(otherBook)
```

Returns `boolean`: whether `model` is of the same class and has the same id.

### $has()

```js
book.$has('title', 'isbn')
```

Returns `boolean`: whether all properties are present (`in`) on the instance.

### $update() / $patch()

```js
await book.$patch({ title: 'Dune Messiah' }, trx?)
```

Updates or patches the instance in the database, sets the new values on it and
resolves to it. Returns `QueryBuilder` resolving to the instance.

### $transaction()

```js
const trx = await book.$transaction()
await book.$transaction(async trx => { … })
await book.$transaction(trx, async trx => { … })
```

Same as [`Model.transaction()`](#static-transaction).

### $validate()

```js
book.$validate(json?, options?)
await book.$validate(json, { async: true })
```

Validates `json` (default: the instance) against the model's schema; with
`graph: true` including relations, else without them. Async `validate()`
functions only run with `async: true`, which returns a promise. Calls
`$beforeValidate(jsonSchema, json, options)` first if the model defines it,
which may change `json`; a schema that it returns is ignored.
`skipValidation: true` returns `json` unvalidated. Returns The validated data,
or a promise of it.

### $validateGraph()

```js
await book.$validateGraph(options?)
```

Validates the instance with its relations, asynchronously. Returns
`Promise<Model>`: the instance.

### $emit()

```js
await book.$emit('event', ...args)
```

Emits an event on the model class with the instance as first argument. Returns
`Promise<any[]>`.

### $filterGraph() / $populateGraph()

```js
const filtered = book.$filterGraph(graph, expr)
const populated = await book.$populateGraph(graph, expr, trx?)
```

Same as [`filterGraph()`](#static-filtergraph) and
[`populateGraph()`](#static-populategraph), for the instance's class.

### $formatDatabaseJson()

```js
$formatDatabaseJson(json)
```

Converts data for the database: datetimes to ISO strings, dates to plain dates,
booleans to integers on SQLite; removes computed properties, and the `url` of
asset files. _Hook, call `super`._

### $parseDatabaseJson()

```js
$parseDatabaseJson(json)
```

Converts data from the database: booleans on SQLite, then `$parseJson()`. _Hook,
call `super`._

### $parseJson()

```js
$parseJson(json, { trusted = false } = {})
```

Converts date strings to `Date` objects (plain dates as local midnight), and
asset files to `AssetFile` objects. Unless `trusted`, asset files need a valid
signature or an allowed import source, else an `AssetError` is thrown, see
[`convertAssetFile()`](storage.md#convertassetfile). _Hook, call `super`._

### $formatJson()

```js
$formatJson(json)
```

Converts data for JSON: removes hidden properties, returns dates as plain dates,
and signs asset files. _Hook, call `super`._

## Relation helpers

```js
import {
  convertRelations,
  convertRelation,
  getRelationClass,
  isThroughRelationClass
} from '@ditojs/objection'
```

The functions that turn [`relations`](#static-relations) into Objection.js
relation mappings. Models call them; they're exported for tools
that work with relation definitions directly.

| Function                                               | Description                                                                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `convertRelations(ownerModelClass, relations, models)` | Converts all relation definitions of a model to relation mappings, keyed by name. Errors are thrown as `RelationError`s naming the relation.                                                     |
| `convertRelation(relation, models)`                    | Converts one relation definition. `models` maps model names to classes, to resolve `from`, `to`, `through` and `modelClass`.                                                                     |
| `getRelationClass(relation)`                           | The Objection.js relation class of a relation type name (`'hasMany'`) or class name (`'HasManyRelation'`), or the relation class itself. `undefined` for unknown names, `null` for other values. |
| `isThroughRelationClass(relationClass)`                | Whether the class is `ManyToManyRelation` or `HasOneThroughRelation` (returns the class, or `undefined`).                                                                                        |

```js
const mapping = convertRelation(
  { relation: 'belongsTo', from: 'Book.authorId', to: 'Author.id' },
  { Book, Author }
)
// { relation: BelongsToOneRelation, modelClass: Author,
//   join: { from: 'Book.authorId', to: 'Author.id' } }
```

## Mixins

```js
import {
  Model,
  TimestampedMixin,
  UserMixin,
  SessionMixin,
  CredentialMixin,
  AssetMixin
} from '@ditojs/objection'
```

Mixins are functions that take a model class and return a subclass of it with
added properties, hooks and methods, e.g.
`class Book extends TimestampedMixin(Model) {}`. Each mixin is also exported
already applied to [`Model`](#class-model), as a ready-made base class:

| Mixin              | Model              |
| ------------------ | ------------------ |
| `TimestampedMixin` | `TimestampedModel` |
| `UserMixin`        | `UserModel`        |
| `SessionMixin`     | `SessionModel`     |
| `CredentialMixin`  | `CredentialModel`  |
| `AssetMixin`       | `AssetModel`       |

The properties a mixin adds merge with the model's own
[`static properties`](#static-properties), like those of any base
class. Mixins also apply to your own base classes, e.g.
`class User extends UserMixin(BaseModel)`.

### TimestampedMixin

```js
import { TimestampedModel } from '@ditojs/objection'

export class Book extends TimestampedModel {
  static properties = {
    title: { type: 'string', required: true }
  }
}
```

Adds two properties, both `type: 'timestamp'` with `default: 'now()'`:

| Property    | Set                          |
| ----------- | ---------------------------- |
| `createdAt` | On insert.                   |
| `updatedAt` | On insert, update and patch. |

The values are set by `before:insert` and `before:update`
[hooks](#static-hooks), which replace or leave out the ones that are passed,
so that clients can't change them.

### UserMixin

```js
import { Model, UserMixin } from '@ditojs/objection'

export class User extends UserMixin(Model) {
  static properties = {
    username: { type: 'string', required: true },
    roles: {
      type: 'array',
      items: { type: 'string', enum: ['editor', 'sales', 'admin'] },
      default: []
    }
  }
}
```

Users that log in with a username and password. Configure them with
[`createUsers()`](./auth.md#createusers), see
[Users](../../guide/server/users.md).

The model must declare its username property (`properties.username` in
`createUsers()`, `'username'` by default) in `static properties` (and in
TypeScript), or `createUsers()` throws. Subclasses inherit their parent's
`createUsers()` settings unless configured with their own.

#### Properties

| Property    | Description                                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `password`  | `string`, computed: not stored, with minimum length from `createUsers()` `minPasswordLength` (`8` by default). Setting it stores its bcrypt hash in `hash`; reading it returns `undefined`.                |
| `hash`      | `string`, hidden: never sent to clients. Models that define it again need `hidden: true`, or their setup throws. Input that isn't [`trusted`](#parsejson) can't set it and throws a 400 `ValidationError`. |
| `lastLogin` | `timestamp`, nullable. Set on each login.                                                                                                                                                                  |

#### `static` setup()

```js
static setup()
```

Defines the accessor of the password property. Call `super.setup()` when
overriding it.

#### $verifyPassword()

```js
const isValid = await user.$verifyPassword(password)
```

Returns `Promise<boolean>`: whether `password` matches the stored hash, `false`
for users without a password and for passwords that aren't strings. Throws an
[`HttpError`](./controllers.md#httperror) with status 503 while too many
passwords wait, see
[Limits on passwords](../../guide/server/users.md#limits-on-passwords).

#### roles

The roles of the user, `string[]`, which
[`authorize`](../../guide/server/controllers.md#authorization) checks. The
mixin doesn't define them: the model does, as a property or as a getter, see
[Users](../../guide/server/users.md#the-logged-in-user).

#### Sessions

`@ditojs/auth` keeps the sessions of logged in users, see
[Users](../../guide/server/users.md). When a session is loaded, its user is
fetched with the query of the model.

### SessionMixin

```js
import { SessionModel } from '@ditojs/objection'

export class Session extends SessionModel {}
```

A model to store the sessions of users in the database. Adds `id` (`string`,
primary), `value` (`object`) and `expiresAt` (`timestamp`, nullable, indexed).
[`createUsers()`](auth.md#createusersoptions) uses the model named `Session` by
default, or another through `session.model`:

```js
const users = createUsers(User, {
  secrets: [process.env.SESSION_SECRET],
  session: { expiresAfter: '24h' }
})
```

[`adapter.deleteExpiredRecords()`](adapter.md#deleteexpiredrecords) deletes
sessions past their `expiresAt`.

### CredentialMixin

```js
import { CredentialModel } from '@ditojs/objection'

export class Credential extends CredentialModel {}
```

A model to store the credentials of users beyond their password: their
[passkeys and TOTP](../../guide/server/users.md). One table holds the
credentials of all user models. [`createUsers()`](auth.md#createusersoptions)
uses the model named `Credential` with `credentials: true`, or another through
`credentials: { model }`, stores the credentials of the users there, and deletes
them along with the users.

| Property     | Description                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | `string`, required: `'passkey'`, or `'totp'`, one per user.                                                                                                                                                 |
| `userModel`  | `string`, required: the name of the user's model class.                                                                                                                                                     |
| `userId`     | `string`, required: the id of the user, also of integer ids.                                                                                                                                                |
| `key`        | `string`, nullable, unique per `userModel`: the credential id of passkeys.                                                                                                                                  |
| `name`       | `string`, nullable: the name of the provider of passkeys, e.g. `'1Password'`.                                                                                                                               |
| `data`       | `object`, hidden: the public key, signature counter and transports of passkeys, the encrypted secret and the time step of the last accepted code of TOTP, along with the hashes of its unused backup codes. |
| `createdAt`  | `timestamp`, set on insert.                                                                                                                                                                                 |
| `lastUsedAt` | `timestamp`, nullable: the time of the last login with the credential.                                                                                                                                      |

Credentials refer to their users without foreign keys, so deleting users
through their model deletes their credentials too.

### AssetMixin

```js
import { AssetModel } from '@ditojs/objection'

export class Asset extends AssetModel {}
```

The model that keeps a record of each file stored for the
[`static assets`](#static-assets) of models, so that files are kept as
long as they're referenced and released when they aren't. Register it under
the name `Asset` (or `AssetModel`), or configure another model via
`assets: { model }` on `createObjectionAdapter()`: the adapter uses that model
when configured, falls back to `Asset` / `AssetModel`, and leaves asset records
out when there is neither.

It includes `TimestampedMixin` and adds:

| Property  | Description                                                                      |
| --------- | -------------------------------------------------------------------------------- |
| `key`     | `string`, required, unique, indexed: the file's key in its storage.              |
| `file`    | `object`: the file's data, an [`AssetFile`](storage.md#assetfile) after parsing. |
| `storage` | `string`, required: the name of the storage.                                     |
| `count`   | `integer`, unsigned, default `0`: the number of references to the file.          |

See [`adapter.releaseUnusedAssets()`](adapter.md#releaseunusedassets) for how
unused files are removed, through
[`adapter.deleteExpiredRecords()`](adapter.md#deleteexpiredrecords).
