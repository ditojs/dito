### Fixes

- **drizzle:** On SQLite, records of tables that declare an integer key with
  `primaryKey({ columns: [table.id] })` can be created without an id. As for
  other ids that the database creates, those sent by clients are ignored.
