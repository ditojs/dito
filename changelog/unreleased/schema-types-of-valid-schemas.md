### Fixes

- **schema:** The types accept more schemas that already work:
  - shared schemas, such as a `Schema<string>`, for optional and nullable values
  - `default: 'now()'` for `Date`
  - any schema for `unknown` values
  - `items` next to the `tuple` of open tuples, such as `[string, ...number[]]`
- **schema:** `validate()` no longer types its `data` as possibly `null` or
  `undefined`, since it isn't called for missing values. Schemas that take any
  value, such as `{ validate }` alone, still call it for `null`.
