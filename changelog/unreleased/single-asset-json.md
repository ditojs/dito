### Fixes

- **objection:** Properties of `type: 'asset'` holding a single asset are
  stored and read as JSON also on databases without JSON columns, such as
  SQLite.
