### Behaviour changes

- **admin:** The admin loads the logged-in user from `api.users.self` and the
  authentication features from the new `api.users.capabilities`, instead of
  `api.users.session` and `authentication` of the `dito` object.
  `session.logout()` resolves to `true` whenever the request succeeds. Users
  controllers that set `allow` need `'get capabilities'`, `'get self'` and the
  member's `get`.

### New

- **server:** `UsersController` answers its authentication features through
  `'get capabilities'`.
