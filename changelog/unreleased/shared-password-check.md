### Behaviour changes

- **objection:** `$verifyPassword()` now also runs a dummy bcrypt comparison
  for non-string passwords (matching `@ditojs/auth` and `@ditojs/drizzle`
  timing) and accepts plain strings only (rejecting boxed `String` objects).
