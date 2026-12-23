### Behaviour changes

- **drizzle:** `defineModel()` refuses properties that are `nullable: true`
  while their column is `notNull()`. Their `null` passed validation and only
  failed in the database.
