### Behaviour changes

- **server, auth, objection, drizzle:** Peer dependency `hono` is now `^5.0.3`
  (was `^4.13.14`), and `@ditojs/objection` now requires peer `objection`
  `^4.4.6`. Applications must upgrade to Hono 5, see
  [Upgrading to 9.x](../../docs/upgrading-to-9.x.md#dependencies).
- **build:** Updated `sass` to `^2.1.0` (was `^1.108.2`), see the
  [Dart Sass 2.0 changelog](https://github.com/sass/dart-sass/blob/main/CHANGELOG.md#200).
- **objection:** `createObjectionAdapter()` with an `assets` option now throws
  at startup when no `Asset` model is registered and `assets.model` is not set
  (8.0 skipped asset handling silently).
