# `class` QueryBuilder

> This page describes `@ditojs/objection`. For apps on Drizzle, see
> [Reading, Saving, and Validating Records](../../../packages/drizzle/README.md#reading-saving-and-validating-records).

```js
import { QueryBuilder } from '@ditojs/objection'
```

Dito.js' `QueryBuilder` extends [Objection.js'
`QueryBuilder`](https://vincit.github.io/objection.js/api/query-builder/),
and is what [`Model.query()`](model.md#static-query) returns. This page lists
what Dito.js adds or changes; all other methods are Objection.js' and Knex's.
[Queries](../../guide/server/queries.md) shows how to use them.

Differences to Objection.js that apply to all queries:

- Model property names in `where…`, `having…`, `select`, `column(s)`,
  `first`, `groupBy` and `orderBy` are expanded to table-qualified references
  (`title` → `Book.title`, `*` → `Book.*`), also with aliases
  (`title AS name`), so that they stay unambiguous in joins.
- `findById()`, `patchAndFetchById()`, `updateAndFetchById()`,
  `deleteById()` and the `…ById()` graph methods report the id in their
  [`NotFoundError`](errors.md).
- Graph writes (`upsert()`, `patchAndFetch()` / `updateAndFetch()` with arrays,
  and the [graph methods](#graph-methods)) reject Objection.js' graph control
  properties `#dbRef`, `#unrelate` and `#delete` with a
  [`GraphError`](errors.md), thrown when the method is called, as such graphs
  often come from clients.

## Shapes

### find()

```js
query.find(shape)
```

Applies a [shape](controllers.md#shapes), or the one that the model
[names](model.md#static-shapes) so, to the query: the properties and
relations it loads, the records it finds and their order. Each call adds to the
query, so that it also chains with `findById()`, on related queries and on
writes such as `patch()`. Also available as
[`Model.find()`](model.md#query-short-cuts). Returns `this`. Throws for keys
and values that shapes don't support, and for unknown names.

```js
const book = await Book.query()
  .find({ properties: { id: true, title: true }, with: { author: true } })
  .findById(1)

await Book.query()
  .find({ where: { isArchived: false } })
  .patch({ isAvailable: false })
```

## Selects

### omit()

```js
query.omit(...properties)
```

Omits properties from the JSON of the resulting models. Returns `this`.

### pluck()

```js
query.pluck(property)
```

Resolves to the values of one property instead of the models, or to one value
after `first()`.

```js
const titles = await Book.query().pluck('title')
```

Returns `this`.

### loadDataPath()

```js
query.loadDataPath(dataPath, options?)
```

Loads what a data path needs: selects a root property, or adds the relations
along the path to the graph. Throws a [`QueryBuilderError`](errors.md) if the
path goes beyond a property that isn't of type `object` or `array`.

#### Parameters

| Name       | Type                 | Description                               |
| ---------- | -------------------- | ----------------------------------------- |
| `dataPath` | `string \| string[]` | The data path, e.g. `'chapters/*/title'`. |
| `options`  | `WithGraphOptions`   | Options for [`withGraph()`](#withgraph).  |

Returns `this`.

### hasNormalSelects()

```js
query.hasNormalSelects()
```

Returns `boolean`: whether the query has `select()`, `column()` or `columns()`.

### hasSpecialSelects()

```js
query.hasSpecialSelects()
```

Returns `boolean`: whether the query only has special selects, such as
`count()`, `distinct()`, `min()`, `max()`, `sum()` or `avg()`.

### selectRaw()

```js
query.selectRaw(sql, bindings?)
```

Short-cut for `select(raw(sql, bindings))`.

```js
const [{ total }] = await Book.query().selectRaw('count(*) as ??', ['total'])
```

Returns `this`.

### raw()

```js
query.raw(sql, bindings?)
```

Creates a Knex raw expression bound to the query.

```js
const query = Book.query()
const books = await query.where('price', '>', query.raw('?', [10]))
```

Returns `Knex.Raw`.

### toSQL()

```js
query.toSQL()
```

Compiles the query without executing it.

```js
const { sql, bindings } = Book.query().where('id', 1).toSQL()
// 'select "Book".* from "Book" where "Book"."id" = ?', [1]
```

Returns `{ sql: string, bindings: unknown[] }`.

## Graphs

### withGraph()

```js
query.withGraph(expr, options?)
```

Objection.js' `withGraph()`. Relations that are already loaded keep their
algorithm; new ones use the last one used (`'fetch'` by default). Only `'fetch'`
and `'join'` are supported, other algorithms throw a
[`QueryBuilderError`](errors.md). Returns `this`.

### withGraphFetched() / withGraphJoined()

```js
query.withGraphFetched(expr, options?)
query.withGraphJoined(expr, options?)
```

`withGraph()` with `algorithm: 'fetch'` / `'join'`. Returns `this`.

## Writes

### insert() / insertAndFetch()

```js
query.insert(data)
query.insertAndFetch(data)
```

Objection.js' methods, which insert arrays of models without their relations,
in one transaction. MySQL inserts them only with their ids: insert them with
`insertGraph()` otherwise.

```js
const books = await Book.query().insert([{ title: 'Dune' }, { title: 'Emma' }])
```

Returns `QueryBuilder` resolving to the inserted model(s).

### upsert() / upsertAndFetch()

```js
query.upsert(data)
query.upsertAndFetch(data)
```

```js
const book = await Book.query().upsert({ id: 1, title: 'Dune' })
const books = await Book.query().upsertAndFetch([
  { id: 1, title: 'Dune' },
  { title: 'Emma' }
])
```

Saves models by their ids: patches the ones that exist and inserts those
without ids or with ids that don't exist yet, in one transaction. Like
`patch()`, they leave relations untouched; use
[`upsertGraph()`](#graph-methods) for graphs. `upsert()` resolves
to the models as passed, `upsertAndFetch()` refetches them; like other finds,
the refetch reads the models by their ids. Models are found by their ids only: the query rejects when it also
has `where()` conditions.

#### Parameters

| Name   | Type                 | Description   |
| ------ | -------------------- | ------------- |
| `data` | `object \| object[]` | The model(s). |

Returns `QueryBuilder` resolving to the model(s).

### patchAndFetch() / updateAndFetch()

```js
query.patchAndFetch(data)
query.updateAndFetch(data)
```

```js
const books = await Book.query().patchAndFetch([
  { id: 1, title: 'Dune' },
  { id: 2, title: 'Emma' }
])
```

Objection.js' methods, also accepting arrays of models, each patched or updated
by its id, in one transaction, without their relations. Models without ids throw
a [`QueryBuilderError`](errors.md) (status 400), ids that don't exist reject
with a [`NotFoundError`](errors.md). Returns `QueryBuilder` resolving to the model(s).

### truncate()

```js
query.truncate({ restart?, cascade? })
```

Empties the table. On PostgreSQL, `restart` (default `true`) restarts the
identity sequences and `cascade` (default `false`) truncates referencing tables
too. Other databases ignore the options.

```js
await Review.query().truncate() // The next review gets id 1 again.
```

Returns `QueryBuilder`.

## Graph methods

```js
query.insertGraph(data, options?)
query.insertGraphAndFetch(data, options?)
query.upsertGraph(data, options?)
query.upsertGraphAndFetch(data, options?)
query.upsertGraphAndFetchById(id, data, options?)
query.patchGraph(data, options?)
query.patchGraphAndFetch(data, options?)
query.patchGraphAndFetchById(id, data, options?)
query.updateGraph(data, options?)
query.updateGraphAndFetch(data, options?)
query.updateGraphAndFetchById(id, data, options?)
```

Objection.js' `insertGraph()` and `upsertGraph()`, with defaults suited to
data from clients, and `patchGraph()` and `updateGraph()`, which write through
`upsertGraph()` with their own defaults. All write graphs in Objection.js'
[strict mode](https://ditojs.github.io/objection/guide/query-examples.html#strict-mode),
which throws for graphs that it can't write as they say, and run in a
transaction of their own, unless the query already is in one:

- Related models with an id or a `#ref` are related as references: only
  their ids are written, plus the `extra` properties of join tables, the rest
  of their data is left out. Models without ids are inserted. `#id` / `#ref`
  references are allowed.
- Relations with [`owner: true`](model.md#static-relations) insert and delete
  their models instead of relating and unrelating them.
- Relations can override the settings through
  [`graphOptions`](model.md#static-relations), and calls through `options`.
- `…ById()` methods take the id separately and report it in a
  [`NotFoundError`](errors.md).
- `…AndFetch…()` methods refetch the graph.

| Method    | Root models                        | `owner` relations                                       | Other relations                          |
| --------- | ---------------------------------- | ------------------------------------------------------- | ---------------------------------------- |
| `insert…` |                                    | `added: 'insert'`                                       | `added: 'relate'`                        |
| `upsert…` | `added: 'insert'`                  | `removed: 'delete'`, `added: 'insert'`                  | `removed: 'unrelate'`, `added: 'relate'` |
| `patch…`  | `added: 'throw'`                   | `removed: 'delete'`, `added: 'throw'`                   | `removed: 'unrelate'`, `added: 'relate'` |
| `update…` | `added: 'throw'`, `kept: 'update'` | `removed: 'delete'`, `added: 'throw'`, `kept: 'update'` | `removed: 'unrelate'`, `added: 'relate'` |

The other settings are `kept: 'patch'` and `created: 'insert'`. All methods
pass `allowRefs: true`, and all but `insert…` pass
`fetchStrategy: 'OnlyNeeded'`.

#### Parameters

| Name      | Type                 | Description                                                       |
| --------- | -------------------- | ----------------------------------------------------------------- |
| `id`      | `Id \| Id[]`         | The root model's id, an array for composite ids (`…ById()` only). |
| `data`    | `object \| object[]` | The graph(s).                                                     |
| `options` | `GraphWriteOptions`  | Overrides of the defaults, see below.                             |

`GraphWriteOptions`, the options of strict `upsertGraph()` calls. `insert…`
takes the options of strict `insertGraph()` calls, without `fetchStrategy` and
with only the `added` and `created` settings:

| Key             | Type                                                | Description                                                                                                                                                                                                                                                    |
| --------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`          | `GraphRootSettings`                                 | Settings of the root models, merged into the defaults.                                                                                                                                                                                                         |
| `relations`     | `{ [expression]: GraphRelationSettings }`           | Settings by relation expression, e.g. `'*'` or `'chapters'`, applied in their order after the defaults and `graphOptions`, setting by setting.                                                                                                                 |
| `fetchStrategy` | `'OnlyNeeded' \| 'OnlyIdentifiers' \| 'Everything'` | What upserts fetch to find the changes.                                                                                                                                                                                                                        |
| `allowRefs`     | `boolean`                                           | Allow `#ref` references.                                                                                                                                                                                                                                       |
| `delta`         | `boolean`                                           | The graph is a delta: its relations keep the rows that it leaves out, and remove the rows marked with `'#removed': true` as their `removed` setting says, see [Deltas](../../guide/server/controllers.md#deltas). `relations` then take no `removed` settings. |

The settings are `removed`, `added`, `kept` and `created`, see Objection.js'
[strict mode](https://ditojs.github.io/objection/guide/query-examples.html#strict-mode).
The options of non-strict graphs, like `relate` or `noDelete`, throw.

Returns `QueryBuilder` resolving to the model(s).

```js
// `chapters` is a relation with `owner: true`, `author` a normal one:
const book = await Book.query().patchGraphAndFetchById(1, {
  title: 'Dune',
  author: { id: 3 }, // Related by its id, its other data isn't written
  chapters: [
    { id: 7, title: 'Prologue' }, // Patched
    { title: 'Epilogue' } // Inserted
  ] // The book's other chapters are deleted
})

// Keep the chapters that the graph leaves out:
await Book.query().patchGraph(data, {
  relations: { chapters: { removed: 'preserve' } }
})

// Insert related models with their ids, instead of relating them:
await Book.query().insertGraph(data, {
  relations: { '*': { added: 'insert' } }
})
```

Hooks of the models that run queries need to run them in
`context.transaction`, see
[strict mode](https://ditojs.github.io/objection/guide/query-examples.html#strict-mode).

## Overrides

`clone()` is overridden to keep the transaction of array writes.

## Dialect

### getDialect()

```js
query.getDialect()
```

Returns `string | null`: the dialect of the query's Knex client, e.g.
`'postgresql'`.

### isPostgreSQL() / isMySQL() / isSQLite() / isMsSQL()

```js
query.isPostgreSQL()
```

Returns `boolean`: whether the dialect is `'postgresql'`, `'mysql'`, `'sqlite3'`
or `'mssql'`.

## Static methods

### `static` mixin()

```js
QueryBuilder.mixin(target)
```

Defines the [query short-cuts](model.md#query-short-cuts) on `target`, each
calling `this.query()[method](…)`. Applied to `Model`; methods that `target`
already has are skipped with a warning.
