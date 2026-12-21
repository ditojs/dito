### New

- **drizzle:** Export `serializeResult()` and `serializeRow()` so custom
  controllers can format dates, strip `hidden` properties and sign assets with
  Dito's serializer.
- **drizzle:** Support `limit`, `offset` and `range` options on
  `fetchRecords()` (returning `{ results, total }` for `range`), and allow
  `Where` conditions and filters to reference SQL computed properties
  (`sql: t => SQL`).

### Fixes

- **drizzle:** Share module-level `WeakMap` and `AsyncLocalStorage` state via
  `globalThis` symbols so duplicate package instances stay coherent.
