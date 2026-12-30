### Behaviour changes

- **admin:** Some types describe what the code does more precisely, which can
  show errors in apps that relied on them:
  - The `item` in `if` of columns is the one that holds the list.
  - `context.routeQuery` has `null` for parameters without a value.
  - `search` of multiselects needs a `filter`.
  - Callbacks of `prefix` and `suffix` have a typed `item`.
  - Tests that assign `window.dito` need to set `base`, `api` and `settings`.
  - `tabs`, `panels` and `forms` can be promises and functions, so types that
    read their entries, e.g. `FormSchema['tabs'][string]`, no longer work.

### New

- **drizzle:** `ShapeNameOf` has the names of the shapes of a model, to type
  functions that take one and return `RecordOf`.

### Fixes

- **admin:** The types accept more of what already works:
  - Field types that apps add to `SchemaByType` in `buttons`, and `false` for
    the default buttons of forms.
  - Views, `items` of menus, `tabs`, `panels`, and `forms` of lists and objects
    that are loaded with `import()`.
  - Handlers of native events such as `onKeydown()`, `style` of affixes, and
    `paragraph` in `nodes` of markup fields.
  - `headers`, and booleans and missing values in the `query` of requests.
  - Callbacks of `itemLabel`, `thumbnailUrl`, `range` and the `filter` of scopes
    that return nothing.
- **admin:** `context.request()` with `cache` no longer shares the answers of
  requests that only differ in their `headers`.
- **admin:** The types have `context.api` with its defaults, and `base`, `api`
  and `settings` of the global `dito`, as always set.
