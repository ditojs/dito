### Behaviour changes

- **admin:** A loaded page belongs to one user, see
  [`session`](docs/api/admin/admin.md#session):
  - Once the session expired, the user, the views and unsaved changes stay while
    the admin asks to log in, also when the login is cancelled.
  - When another user logs in, the admin loads its start page. Waiting saves
    aren't sent in the name of the other user anymore, also when they logged in
    in another tab, which a message tells.
  - `logout()` asks about unsaved changes and loads the start page. Code after
    it may not run anymore.
- **admin:** `context.user` of schema callbacks isn't `null` anymore, so checks
  for it can go. Only fields of the login dialog have no user before the first
  login.
- **server:** `createApi()` answers 401 to requests with a `Dito-User` header, as
  the admin sends it, when another user is logged in. `createHono()` allows the
  header for other origins. Apps with CORS middleware of their own need to add
  it to their allowed headers.
