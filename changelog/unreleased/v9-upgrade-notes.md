### Behaviour changes

- **objection:** `createObjectionAdapter()` with an `assets` option now throws
  at startup when no `Asset` model is registered and `assets.model` is not set
  (8.1 skipped asset handling silently).
