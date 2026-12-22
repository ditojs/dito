### Breaking changes

- **objection:** Renamed the shape key `query` to `modify` with no alias.
  Rename `find: { query }` to `find: { modify }` in model controllers, named
  `static shapes`, and `find()` calls.

### Behaviour changes

- **objection:** List parameter errors (`range`, `order`, unknown query
  parameters) now respond with plain 400 `HttpError` instead of
  `QueryBuilderError`.
- **objection:** Default `get :id` actions no longer run a redundant existence
  query before fetching the record; existence checks still run before custom
  `get :id` handlers and middleware.
- **objection:** Filter names now match `[^:]+` (allowing hyphenated names) and
  filters missing `:` respond with `Invalid filter` instead of
  `Unknown filter: 'undefined'`.
- **objection:** `order` query parameters now default direction explicitly to
  `'asc'` and reject extra tokens beyond 3 (`Invalid nulls order`).
- **objection:** Version lookups now accept string values on the returned
  record directly instead of re-reading them from the database (only relevant
  for `timestamp` columns returned as strings by a driver; raw update
  expressions remain objects and are still re-read).
- **drizzle:** `get :id` now runs the controller's existence check in
  `setupVariables` before custom `get :id` handlers and middleware when the
  controller is a relation or has a `find` filter.
- **drizzle:** Reading back a record's stored version now also writes it into
  the returned record when the version property is present on the record.

### Fixes

- **objection:** User-change relation lookups and upload asset lookups now guard
  against inherited prototype properties with `Object.hasOwn()`.
