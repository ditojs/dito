### Behaviour changes

- **admin:** More mistakes in the fields of typed items are type errors:
  - `undefined` as a field of records such as `Record<string, unknown>`, which
    fails when the schema is set up.
  - Forms and callbacks of lists with several types of items, e.g.
    `(Image | Text)[]`, that only accept one of them. Use `forms` for a form per
    type.

### Fixes

- **admin:** Callbacks inside fields of `any`, `unknown` and `any[]` values, and
  in lists with several types of items, have types instead of an implicit
  `any`.
- **admin:** Schemas of `Record<string, unknown>` and untyped schemas are
  assignable to each other, e.g. `Field<Record<string, unknown>>` and `Field`.
