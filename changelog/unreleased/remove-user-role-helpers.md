### Behaviour changes

- **app:** `UserMixin` loses `$hasRole()` and `$hasOwner()`. `authorize` reads
  the `roles` of the user, which the model defines as a property or a getter:
  use `user.roles?.includes('admin')` or a method of your user model, and
  `user.$is(owner)`.
