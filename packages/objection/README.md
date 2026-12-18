# Dito.js Objection

Dito.js is a declarative web framework with a focus on API driven development,
built on web standards, Objection.js and Vue.js.

Released in 2018 under the MIT license, with support by https://lineto.com/

`@ditojs/objection` has the models of Dito.js, on Objection.js, and runs them on
`@ditojs/server`:

```js
import { createApi, createHono } from '@ditojs/server'
import {
  createObjectionAdapter,
  defineModelController
} from '@ditojs/objection'

const authors = defineModelController({
  model: Author,
  path: 'authors',
  authorize: 'admin',
  actions: {
    'get': true,
    'get :id': true,
    'patch :id': async ({ database, next }) => {
      const author = await next()
      await Change.query(database).insert({ authorId: author.id })
      return author
    }
  }
})

const hono = createHono()
hono.route(
  '/api',
  createApi({
    controllers: [authors],
    users,
    adapter: createObjectionAdapter(app, { knex, models })
  })
)
```

- `get`, `post`, `get :id`, `patch :id` and `delete :id` have default handlers.
- `get` takes the query parameters `filter`, `order` and `range`.
- `find`, `filters`, `maxRows`, `graph` and `delta` are settings of the
  controller. `find` says as data what all actions find and load, and
  `patch :id` can have its own `delta`, in place of the controller's.
- `fetchRecords()` loads the list that the request asks for, and
  `defineListAction()` declares further lists, each with its own `find` and
  `maxRows`.
- In actions that start with `:id`, `id` is the id of the path in the type of the
  model's id, and `fetchRecord()` loads the record through `find`, or responds
  with 404. Middleware reads them from `c.var`.
- `createQuery()` returns a new query of the model with the `find` of the
  controller, in the transaction of the action, without the query parameters
  of the request.
- If the model has a version, `patch :id` refuses stale saves with 412, and
  `get :id` also routes `get :id/record-version`.
- `relations` routes the related records of each record, see below.
- `database` is the knex of the adapter, or the transaction of a write. Pass
  it to each query, and save changes of records explicitly.
- Changes of the passwords and usernames of existing users need confirmed
  access, also in graphs.

`relations` routes the records of to-many relations below their parent, here at
`orders/:parentId/lines` and `orders/:parentId/lines/:id`:

```js
const orders = defineModelController({
  model: Order,
  path: 'orders',
  authorize: 'admin',
  actions: { 'get :id': true, 'patch :id': true },
  relations: {
    lines: {
      actions: { 'get': true, 'post': { authorize: 'sales' } }
    }
  }
})
```

- Relations that own their records create and delete them. The others link
  existing records by their ids, and unlink them.
- Reading needs the authorization of the parent's `get :id`. Changes also need
  the one of its `patch :id`, unless the relation authorizes them itself.
- `parentId` is the id of the parent, while `id` and `fetchRecord()` are those of
  the related record. The functions of the parent's `authorize` get its id as
  `params.id`.
- Relations use the `graph`, `delta` and `transacted` of their controller,
  but not its `find` and mixins.
- Define controllers with `relations` after the setup of the app.

The adapter also stores the users of `createUsers()` of `@ditojs/auth`, with the
models in `app.session.modelClass` and
`app.authentication.credentials.modelClass` of the configuration.

`defineUploads()` adds the actions of upload components, which store files in
the storages of the app:

```js
const stories = defineModelController({
  model: Story,
  path: 'stories',
  authorize: 'editor',
  mixins: [defineUploads(app, Story.definition.assets)],
  actions: { 'post': true, 'patch :id': true }
})
```
