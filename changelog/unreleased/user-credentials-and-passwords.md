### Behaviour changes

- **objection:** `UserMixin` no longer falls back to auto-discovering a single
  `CredentialMixin` model when deleting users; configure `credentials` in
  `createUsers()` or name the model `Credential`. Removed the unused
  `UserMixin.credentialClass` static property.

### New

- **auth, objection, drizzle:** `createUsers()` accepts `minPasswordLength`,
  applied to model writes, `setPassword()` of the built-in adapters, and
  password change/reset actions, never at login. Without it, the user model's
  own minimum holds (`8` by default).
