### Behaviour changes

- **drizzle:** On MySQL, conditions that compare numbers with other text, such
  as `{ stock: { ne: 'abc' } }`, fail with status 400, as on PostgreSQL. They
  found nothing before.

### Fixes

- **drizzle:** Conditions on boolean columns take the texts `'true'` and
  `'false'` on SQLite and MySQL too, and refuse others. On SQLite, `'false'`
  found the records with `true`.
