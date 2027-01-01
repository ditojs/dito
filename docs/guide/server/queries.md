# Queries

> This page describes `@ditojs/objection`. For apps on Drizzle, see
> [Reading, Saving, and Validating Records](../../../packages/drizzle/README.md#reading-saving-and-validating-records).

Models are read and written through queries. `Model.query()` starts one with
Dito.js' query builder, which extends
[Objection.js' query builder](https://vincit.github.io/objection.js/api/query-builder/),
which in turn builds on [Knex.js](https://knexjs.org/guide/query-builder.html).
Everything in their documentation works in Dito.js too.

```js
const books = await Book.query()
  .where('price', '<', 20)
  .withGraph('author')
  .orderBy('title')
```

The [`QueryBuilder` API](../../api/server/query-builder.md) lists what Dito.js
adds and changes.

To try out queries, start the [console](index.md#command-line-tool), and call
`.debug()` on a query to log its SQL.

## Short-cuts

Common query methods can be called on the model class directly, without
`query()`:

```js
const book = await Book.findById(1)
const cheapBooks = await Book.where('price', '<', 10)
const emma = await Book.findOne({ title: 'Emma' })
const recent = await Book.find({ where: { year: { gte: 2000 } } })
await Book.insert({ title: 'Persuasion', authorId: 2 })
```

The [`Model` API](../../api/server/model.md#query-short-cuts) lists them.
Methods that aren't among them, e.g. `orderBy()` or `limit()`, need `query()`
first, or follow one of the short-cuts.

## Property names

Use property names in queries; with `knex.normalizeDbNames`, Knex converts
them to column names. In `where…()`, `select()`, `orderBy()` and similar
methods, Dito.js also qualifies property names with the table, so that they
stay unambiguous in joins: `where('title', …)` queries `Book.title`.

## Reading

`findById()` and `findOne()` resolve to `undefined` when nothing is found. Add
`throwIfNotFound()` to respond with a 404 error instead:

```js
const book = await Book.findById(id).throwIfNotFound()
```

`Book.count()` counts the rows. `withGraph()` loads relations, see
[Relations](relations.md#loading-relations).

### Shapes

`find()` applies a [shape](../../api/server/controllers.md#shapes) to a query:
plain data that says which records it finds and what it loads of them. Each
call adds to the query, which chains on, also on related queries and writes:

```js
const book = await Book.query()
  .find({ properties: { id: true, title: true }, with: { author: true } })
  .findById(1)

await Book.query()
  .find({ where: { isArchived: false } })
  .patch({ isAvailable: false })
```

[Model controllers](controllers.md#finding-records) say what they find with
shapes too.

### Named shapes

A model names the shapes that the app uses in several places in its
`static shapes`. Wherever a shape of the model is expected, its name works
too: in `find()`, in `find` of controllers, actions and `createUsers()`, and
for a relation in `with`, where it names a shape of the related model:

```js
class Author extends Model {
  static shapes = {
    choose: { properties: { id: true, name: true } }
  }
}

class Book extends Model {
  static shapes = {
    listed: {
      properties: { id: true, title: true },
      with: { author: 'choose' },
      orderBy: { title: 'asc' }
    },
    // A function is called each time the shape is used:
    published: () => ({ where: { publishedAt: { lte: new Date() } } })
  }
}

const books = await Book.query().find('listed')
```

Names are resolved when the query is built, so that the shapes of models can
name each other. Unknown names throw. To build a shape from another, spread
it: `{ ...Book.shapes.listed, where: { isArchived: false } }`.

## Writing

```js
const book = await Book.insertAndFetch({ title: 'Emma', authorId: 2 })
await Book.query().patch({ isAvailable: false }).where('stock', 0)
const updated = await Book.patchAndFetchById(book.id, { price: 9.5 })
await Book.deleteById(book.id)
```

- `insert()` and `insertAndFetch()` take one model or an array.
- `patch…()` changes only the given properties, `update…()` replaces the
  model.
- `patchAndFetch()` and `updateAndFetch()` also take an array of models with
  ids, and save each of them by its id. Models without ids throw.
- On a model instance, `book.$patch(data)` and `book.$update(data)` save and
  set the changes.

Writes validate the data, see [Validation](validation.md). Writes of arrays run
in one transaction.

`upsert()` and `upsertAndFetch()` save models by their ids: they patch the
models that exist, and insert the models without ids or with ids that don't
exist yet:

```js
const books = await Book.upsertAndFetch([
  { id: 1, price: 8 },   // Patched
  { title: 'Emma' }      // Inserted
])
```

Models are found by their ids only, so don't combine `upsert()` with
`where()` or `findById()`.

All these methods leave the relations of the models untouched. To save
relations too, use the graph methods.

## Graphs

A graph is a model with its related models, nested in the data:

```js
const book = await Book.upsertGraphAndFetch({
  id: 1,
  title: 'Emma',
  author: { id: 2 },
  chapters: [
    { id: 7, title: 'Volume I' },
    { title: 'Volume II' }
  ]
})
```

The graph methods save graphs through Objection.js' `insertGraph()` and
`upsertGraph()` in
[strict mode](https://ditojs.github.io/objection/guide/query-examples.html#strict-mode),
with settings suited to data that comes from clients, in a transaction of
their own unless the query already is in one. Hooks that run queries need to
run them in `context.transaction`: queries through another connection wait for
the transaction, and on SQLite they deadlock.

- `insertGraph…()` inserts the graph. Related models with ids are related,
  not inserted: to insert full graphs with ids, as seeds do, pass
  `{ relations: { '*': { added: 'insert' } } }`.
- `upsertGraph…()` saves the graph: it inserts new models, patches
  existing ones, and unrelates or deletes related models that are missing
  from the graph.
- `patchGraph…()` is like upsert, but doesn't insert models with ids that
  don't exist; `updateGraph…()` is like patch, but replaces the models.

Each comes as `…Graph()`, `…GraphAndFetch()` and, except for insert,
`…GraphAndFetchById(id, data)`. Whether related models are inserted and
deleted, or related and unrelated, depends on the relation's
[`owner`](relations.md#owners) setting. The relation's `graphOptions`, and
the strict settings passed as second argument, change this:

```js
await Book.patchGraph(data, {
  // Keep the chapters that the graph leaves out:
  relations: { chapters: { removed: 'preserve' } }
})
```

See the
[graph methods in the API](../../api/server/query-builder.md#graph-methods).
Controllers with `graph` limit
[which related records they save](controllers.md#saving-related-records).

In the graph above, the book is related to the existing author 2, chapter 7
is patched, and the second chapter is inserted. As `chapters` is an owner
relation, its chapters that are missing from the graph are deleted.

References are reduced to their ids, plus the `extra` properties of
[join tables](relations.md#join-models-and-tables), before the graph is
written: the other data of related models is never written, and updates
patch the `extra` properties of references, like `rank` in
`genres: [{ id: 2, rank: 7 }]`. Ids that don't exist are rejected with a
`NotFoundError`.

Strict mode also rejects graphs that contradict themselves with a
[`GraphError`](../../api/server/errors.md): keys that contradict their
relation, like the `bookId` of a chapter in the graph of another book, and
copies of a model with different values. Graphs fetched with
`withGraphFetched()` can be sent back unchanged.

Graphs can reference models created in the same graph with Objection.js'
`#id` and `#ref`:

```js
await Book.insertGraph([
  { title: 'Emma', genres: [{ '#id': 'classic', name: 'Classic' }] },
  { title: 'Persuasion', genres: [{ '#ref': 'classic' }] }
])
```

As graphs often come from clients, the control properties `#dbRef`,
`#unrelate` and `#delete` are rejected with a
[`GraphError`](errors.md).

## Transactions

`Model.transaction()` runs a function in a transaction. Pass the transaction
to every query that should be part of it:

```js
await Order.transaction(async trx => {
  const order = await Order.query(trx).insertGraphAndFetch(data)
  for (const { bookId, quantity } of order.lines) {
    await Book.query(trx).findById(bookId).decrement('stock', quantity)
  }
  return order
})
```

The short-cuts on the model class don't take a transaction and always run
outside of it, also inside transacted actions: use `Model.query(trx)` for
queries in a transaction. Instance methods take it as last argument, e.g.
`book.$patch(data, trx)`.

The writing actions of controllers run in a transaction, and their handlers
receive it as `database`, to pass to each query: `Book.query(database)`, see
[Controllers](controllers.md#transactions). Code that runs deeper in a
request reaches it as `app.requestLocals.transaction`.

## Raw SQL

Objection's `raw()` and Knex's `whereRaw()` and similar methods work as
usual. Dito.js adds `selectRaw()`:

```js
const counts = await Book.query()
  .select('authorId')
  .selectRaw('count(*) as count')
  .groupBy('authorId')
```

## Filters

Filters are the named conditions of requests, such as a search text or a date
range of the admin's filter panels. Model controllers declare them, with a
schema for their value, see [Filters](controllers.md#filters).
