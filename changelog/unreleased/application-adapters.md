### Behaviour changes

- **server:** `createApi()` now derives its adapter from its model controllers
  (or from `users` when there are no model controllers) and throws if
  controllers mix adapters or conflict with an explicit `adapter`. Pass
  `adapter` only for APIs without model controllers or `users`, see
  [Upgrading to 9.x](../../docs/upgrading-to-9.x.md#application-adapters).
- **app, objection, drizzle:** Adapters are now registered explicitly via
  `new Application({ adapters })` and exposed on `app.adapters`.
  `createObjectionAdapter()` (and `new ObjectionAdapter()`) and
  `createDrizzleAdapter()` no longer take `app` as their first argument or
  auto-register, and `createDrizzleAdapter()` renames `createDatabase` to
  `database`, see
  [Upgrading to 9.x](../../docs/upgrading-to-9.x.md#application-adapters).
- **auth:** `createUsers()` now derives its adapter from the user model and no
  longer accepts an `adapter` option, see
  [Upgrading to 9.x](../../docs/upgrading-to-9.x.md#application-adapters).

### New

- **app:** `ApplicationAdapters` interface for module augmentation to type
  `app.adapters`, matching `ApplicationServices` and `ApplicationStorages`.

### Fixes

- **objection, drizzle:** User sources in `@ditojs/objection` and
  `@ditojs/drizzle`, and `@ditojs/drizzle` record helpers, now only reuse
  `c.var.database` / `requestLocals.transaction` when it belongs to their own
  adapter, instead of borrowing another adapter's handle.
