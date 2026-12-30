### Behaviour changes

- **server, drizzle:** The `user` of handlers has no `null` in its type where
  `authorize` guarantees a user, with roles or type guards, so checks for it can
  show errors of linters. See
  [The type of user](docs/api/server/controllers.md#the-type-of-user).

### New

- **server:** Functions of `authorize` can be type guards that type `user`, and
  `authorize` accepts readonly lists.
- **auth:** `users.isSelf` is a type guard for `user`.
