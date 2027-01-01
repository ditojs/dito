### Behaviour changes

- **server, objection, drizzle:** With `graph: true`, `post` and `patch :id` of
  model controllers save what the record owns, and links that only change the
  record itself or a join table. Other relations answer 400 until the controller
  names them, e.g. `graph: { related: ['orders'] }`, see
  [Saving related records](docs/guide/server/controllers.md#saving-related-records).
  In apps with `graph: true`:
  - Name the relations without `owner: true` or `ownedRelations` whose lists or
    single records forms edit, also below owned ones, e.g. `'sets.cuts'`.
  - Set `exclude: true` on lists without a `resource` that forms only show.
  - On Drizzle, single records that hold the key, which saves ignored before,
    can't be named. Make the relation owned, or exclude them.
  - On Objection, also name relations with `graphOptions` that set `added`, or
    `removed` to `'delete'`, and links to records whose id is hidden.
