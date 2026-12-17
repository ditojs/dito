### Behaviour changes

- **app:** New passwords of `UserMixin` need at least 8 characters, not 1.
  Existing passwords still log in. Models set another length on their
  password property: `password: { type: 'string', computed: true, minLength: 12 }`.
