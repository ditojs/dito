### New

- **auth:** `createUsers()` takes `find`, a shape that says which users log in
  and have sessions, and what is loaded of them. It replaces the
  `sessionScope` option of `UserMixin`.

### Behaviour changes

- **objection:** The static `sessionQuery()` of `UserMixin` is removed: set
  `find` of `createUsers()` instead of overriding it.
