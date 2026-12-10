### Fixes

- **admin:** The types of `api.users` accept a path, as in `users: 'users'`.
- **admin:** The types of the handlers in `api.resources` receive resource objects only, as the admin passes no paths to them.
- **admin:** The types of the `label` of filters accept what the `label` of fields accepts: `html`, `{ text, prefix, suffix }`, `false` and callbacks.
