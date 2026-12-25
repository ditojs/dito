### Fixes

- **admin:** `defineField()` returns the schema of the field's type instead of
  any field. Spreading several shared fields into one no longer slows down
  type checking or fails with TS2590.
