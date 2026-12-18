### New

- **objection:** Model and relation controllers give their actions
  `createQuery()`: a new query with the `find` of the controller, in the
  transaction of the action, and in relations for the records of the parent.
  See
  [Custom actions](docs/guide/server/controllers.md#custom-actions).
- **server:** `authorize` takes lists of roles and functions, of which any
  grants access: `authorize: ['admin', isOwner]`. `authorize: false` lets nobody
  in.
