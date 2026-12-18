### Fixes

- **objection:** Validation of model instances only reads the properties that
  they hold, not the getters of computed properties, which made graph inserts
  and upserts fail for models whose getters return other values than their
  schema allows.
