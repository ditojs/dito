### New

- **drizzle:** `fetchRecord()` and `fetchRecords()` return records typed by the
  model and the shape. Register the models and the database of the app to type
  related records and databases too, and name the types with `RecordOf` and
  `Database`, see
  [Types of Records](https://github.com/ditojs/dito/tree/main/packages/drizzle#types-of-records).
  Nothing changes at runtime, but type checks can report new errors in apps.
- **drizzle:** `insertRecord()` and `patchRecord()` check the names and values of
  what they save, `RecordData` names its type, and hooks and the handlers of
  model controllers are typed by their model.
