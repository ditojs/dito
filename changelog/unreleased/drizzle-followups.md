### New

- **drizzle:** Export `serializeResult()` so custom controllers can format
  dates, strip `hidden` properties and sign assets with Dito's serializer.
- **drizzle:** Support `limit` and `offset` options on `fetchRecords()`, and
  allow `Where` conditions and filters to reference SQL computed properties
  (`sql: t => SQL`).
