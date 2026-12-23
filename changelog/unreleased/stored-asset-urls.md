### Behaviour changes

- **drizzle:** Asset files are stored without their `url`. Dito's loading
  functions, save hooks and asset lookups set the `url` that the storage has
  now. Rows that apps read directly, such as with `db.select()`, have no `url`
  on newly saved files.
