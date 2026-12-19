### Behaviour changes

- **objection:** Model scopes and modifiers (`static scopes`, `withScope()`,
  `applyScope()`, `ignoreScope()`, `default` scope, `QueryParameters`,
  `allowScope`, `allowParam`, and `scope` / `modify` on controllers and
  relations) are removed in favour of shapes and `find`, see
  [Queries](../../docs/upgrading-to-8.x.md#queries).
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
- **admin:** List scopes no longer send a `scope` query parameter; scopes with
  `filter` send their filters.

### New

- **objection:** Plain-data shapes (`properties`, `with` including `true`,
  `where`, `orderBy`, `query`) work in `query.find()`, `Model.find()`,
  `static shapes` (named shapes, including functions),
  `defineModelController()`, `defineListAction()`, `createQuery()`,
  `fetchRecord()` and `fetchRecords()`, see
  [Shapes](../../docs/guide/server/queries.md#shapes).
