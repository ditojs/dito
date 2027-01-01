### Behaviour changes

- **objection:** `post` actions of model controllers ignore client-supplied
  values for database-generated integer primary keys, on the record and on new
  owned records in graphs, matching `@ditojs/drizzle`. Explicit non-generated
  primary keys (such as strings or required ids), seeds, and direct model
  queries stay writable.

### Fixes

- **objection:** `post` and `patch :id` of model controllers leave out
  `belongsTo` relations whose foreign key property is hidden or is the model's
  version property.
