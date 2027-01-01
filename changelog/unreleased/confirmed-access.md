### Behaviour changes

- **server, auth:** Changing the `roles` of users in model controllers, and
  creating users with `roles`, needs confirmed access, as changing passwords
  does. The admin asks for it. Other clients get status 403 with
  `confirmationRequired`, see
  [Confirmed access](docs/guide/server/users.md#confirmed-access).
- **auth:** `confirmedAccess.expiresAfter` of `createUsers()` replaces
  `reconfirmAfter`, which throws now.

### New

- **auth:** `confirmedAccess.propertyChanges` of `createUsers()` names further
  properties of users whose changes need confirmed access.
