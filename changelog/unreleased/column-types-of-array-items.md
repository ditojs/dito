### Behaviour changes

- **drizzle:** Rules with `items` or `tuple` for Postgres array columns also
  check the type, the allowed values and the length that the column sets for
  each item, which only the database refused before.
