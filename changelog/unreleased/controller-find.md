### New

- **objection:** Model controllers and relations take `find`, a function
  that changes the queries of all their actions by the request: which
  records they find, and what they load of them.
- **objection:** `defineListAction()` declares further lists of a
  controller, each with its own `find` and `maxRows`. Handlers load lists
  with `fetchRecords()`, and `fetchRecord()` takes a `find` of its own.

### Behaviour changes

- **objection:** The `scope` and `modify` settings of model controllers and
  their actions are removed, in favour of `find`. Actions can't replace the
  `find` of their controller, only narrow it down.
- **objection:** Requests can't ask for scopes: the `scope` query parameter
  and `allowScope` are removed, with `allowScope()`, `clearAllowScope()` and
  the trailing boolean of `withScope()` and `applyScope()` of the query
  builder.
- **objection:** Lists take the query parameters `filter`, `order` and
  `range` only. `limit`, `offset` and `allowParam` are removed, and
  `get :id` and `delete :id` read no query parameters.
- **objection:** Record actions respond with 404 for records that the
  scopes of `find` leave out, also `delete :id`.
- **objection:** Relations of controllers don't use the graph scopes of
  their parent.
- **admin:** The scopes of lists send no `scope` to the server: those with
  `filter` send their filters, the others nothing.
