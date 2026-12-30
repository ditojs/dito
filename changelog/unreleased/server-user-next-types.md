### Behaviour changes

- **drizzle:** `next()` has a type in the default actions of model controllers,
  so casting its result to an unrelated type can show an error.

### New

- **server:** Apps can type the signed-in `user` of all their controllers, by
  adding `user` to the interface `DitoVariables`.
- **drizzle:** `next()` returns the typed records in `get`, `post`, `get :id` and
  `patch :id` of model controllers, and `{ count: number }` in `delete :id`.
