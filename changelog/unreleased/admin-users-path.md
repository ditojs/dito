### Behaviour changes

- **admin:** `api.users` is only the path of the users controller, `'users'`
  by default, under which the admin requests the actions of
  `users.defineActions()` by their names; the resources of `login`, `logout`,
  `capabilities` and `self` are gone. See
  [Admin](../../docs/upgrading-to-8.x.md#admin).
