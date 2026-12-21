### Behaviour changes

- **app, objection:** The `dito` CLI moved from `@ditojs/objection` to
  `@ditojs/app` and now takes the path to the module exporting the
  `Application` instance (e.g. `./src/server/app.js`) for every command,
  including Knex migrations. Update `package.json` scripts that previously
  passed `./src/server/adapter.js` or `./config/index.js`, see
  [Upgrading to 9.x](../../docs/upgrading-to-9.x.md).

### New

- **app:** The unified `dito` CLI runs across all adapters registered on the
  application, supports `--adapter=<key>` to scope any command or `console`
  session, exposes `adapters` in `dito console` when multiple adapters are
  registered, and coordinates `findOrphanedFiles()`, `recountAssets()`, and
  `releaseUnusedAssets()` across adapters sharing storages or asset tables.
