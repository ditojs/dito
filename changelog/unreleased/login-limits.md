### Behaviour changes

- **auth:** Wrong passwords make their client wait: logins and `confirm-access`
  answer 429 with `Retry-After` after 5 wrong passwords for a username, or 50 in
  15 minutes, from the same address, and while 5 passwords of an address are
  compared, see
  [Limits on passwords](docs/guide/server/users.md#limits-on-passwords).
  - Show the message of the answer in login forms of your own.
  - Behind a proxy, set the `proxy` option of `createHono()` to the number of
    proxies, as the limits need the address of the client.
  - Set `limitLogins: false` in `createUsers()` to turn these limits off.
- **auth, objection, drizzle:** Passwords are compared one after another. While
  50 wait, further ones answer 503 with `Retry-After`.
- **auth:** `users.verifyLogin()` throws an `HttpError` in these cases, where it
  only resolved to `null` before.

### Fixes

- **server:** `getClientAddress()` leaves out the port, and the brackets of IPv6
  addresses, that some proxies add in `X-Forwarded-For`.
