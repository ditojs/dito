### Behaviour changes

- **admin:** In fields that hold a related item, the types refuse `multiple`,
  `searchable`, `stayOpen` and `taggable` with `type: 'select'`, as in other
  fields. Use `type: 'multiselect'` instead. There, the `item` in their
  callbacks is typed instead of `any`.

### New

- **admin:** Apps add the schemas of their own field types to `SchemaByType`, so
  that `Field` and `Fields` accept them, see
  [`defineType()`](docs/api/admin/types.md#definetype).

### Fixes

- **admin:** The types accept more schemas that already work:
  - numbers and `{ text }` as results of `render()`
  - all options of multiselects that hold a related item, such as `search`
  - `{ label, value }` as results of `search`
