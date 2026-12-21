### Behaviour changes

- **app, objection:** Consolidate duration parsing into `@ditojs/app`
  and reject non-finite (`Infinity`, `NaN`) and non-string duration values in
  `checkDuration()`.
