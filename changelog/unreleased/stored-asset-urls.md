### Fixes

- **drizzle:** Store asset files without `url` and `signature`, and add the
  storage's current `url` when loading records, save hooks and asset lookups.
  Rows read past Dito's loading functions (such as `db.select()`) have no
  `url` on newly written files.
