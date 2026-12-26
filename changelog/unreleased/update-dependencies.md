### Behaviour changes

- **build:** `sass` is `^2.3.0`, which refuses compound selectors without
  whitespace between them, such as `[class]a`.
- **admin, ui:** Escape in a date or time field with a closed popup cancels the
  dialog around it, as in other fields. An open popup still closes first.
- **admin, ui:** Date fields accept days while typing that the month doesn't
  have, such as 31 November, and change them to its last day when the focus
  leaves the field.

### Fixes

- **admin, ui:** The peer dependency `reka-ui` is `^2.13.0`, and `vue-router` is
  `^5.7.7`.
- **server, auth, objection, drizzle:** The peer dependency `hono` is `^5.0.5`.
