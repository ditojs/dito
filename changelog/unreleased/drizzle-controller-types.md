### Fixes

- **drizzle:** In handlers of model controllers, `fetchRecords()` is typed as
  `{ results, total }` too, which it returns for requests with `range`. Check
  with `Array.isArray()` before using it as a list.
- **drizzle:** Controllers whose `find` returns either the name of a shape or a
  shape type their records by both, instead of with all columns.
- **drizzle:** The types refuse unknown shapes, properties and relations also in
  the `with` of an inline `find`, and controllers for to-one relations. To load
  columns of a join table in a to-one relation, annotate its shape as `Shape`.
