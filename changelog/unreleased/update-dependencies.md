### Fixes

- **admin, ui:** The peer dependency `reka-ui` is `^2.13.0`, and `vue-router` is
  `^5.7.7`.
- **server, auth, objection, drizzle:** The peer dependency `hono` is `^5.0.5`.
- **build:** `sass` is `^2.3.0`, which refuses compound selectors without
  whitespace between them, such as `[class]a`.
