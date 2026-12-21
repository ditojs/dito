### Behaviour changes

- **app, objection, drizzle:** Consolidate duration parsing into `@ditojs/app`
  and reject non-finite (`Infinity`, `NaN`) and non-string duration values in
  `checkDuration()`.

### Fixes

- **app:** Normalize record ids (numbers, strings, bigints, and composite keys)
  when deduplicating cross-adapter asset references.
- **drizzle:** Ignore `undefined` relation keys in graph validation and
  planning instead of rejecting or throwing on them.
