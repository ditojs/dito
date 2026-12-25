### Fixes

- **schema:** The types accept `tuple` for lists of any length, such as
  `number[]`.
- **drizzle:** `tuple` rules of Postgres array columns refuse lists with more
  items than the tuple has. Add `items` to the rule to allow further ones.
