### Behaviour changes

- **app, objection:** `@ditojs/app` no longer depends on Objection.js and knex.
  Models, mixins, the query builder, schemas, the validator, their errors and
  the `dito` CLI are part of `@ditojs/objection`: import `Model`,
  `QueryBuilder`, `Validator`, `UserMixin`, `DatabaseError` and the others from
  there. `Application`, the storages, services and the other errors stay in
  `@ditojs/app`.
- **objection:** `createObjectionAdapter(app, { knex, models, validator, assets,
session, authentication, deleteExpiredRecordsEvery })` creates the knex and
  registers the models, which `new Application()` and its `config` did before.
  The adapter has what the application had for them: `adapter.knex`,
  `adapter.models`, `adapter.validator`, `adapter.getModel()`,
  `adapter.compileJsonSchema()`, `adapter.createAssets()`,
  `adapter.deleteExpiredRecords()` and the others. Create it once per
  application.
- **objection:** Models have their adapter in `Model.adapter`, next to
  `Model.app`, and the `validate` functions of schemas receive it as `adapter`.
- **objection:** `defineUploads(adapter, uploads)` takes the adapter in place of
  the application.
- **objection:** The `dito` CLI takes the path of a module that exports the
  adapter in place of the application. Its console has `adapter` next to `app`.
- **app:** `Application` and `useApp()` take no type parameter for the models:
  pass it to `createObjectionAdapter<Models>()`.

### New

- **app:** The `after:setup` event follows `app.setup()`, and the
  `RequestLocals` interface types `app.requestLocals`, for other packages to
  extend.
