### Behaviour changes

- **objection:** The shape key `query` is now called `modify`, without an
  alias: rename it in `find`, `static shapes` and `find()`, see
  [Upgrading from 9.1 to 9.2](../../docs/upgrading-to-9.x.md#upgrading-from-91-to-92).
- **objection:** Invalid `range`, `order` and other list parameters throw an
  `HttpError` with status 400 instead of a `QueryBuilderError`, and `order`
  rejects additional words.
- **drizzle:** Custom `get :id` actions respond with 404 for records that
  `find` of the controller doesn't find, as the other record actions do.

### New

- **objection:** Names of filters can contain other characters than letters,
  digits and underscores, such as `created-at`.

### Fixes

- **objection:** The default `get :id` runs one query instead of two.
