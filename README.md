# Dito.js

Dito.js is a declarative and modern web framework with a focus on API driven
development, based on Hono, Drizzle ORM or Objection.js, and Vue.js

Dito.js consists of two main components: **Dito.js Server**, providing all
classes and methods to build the server architecture, and **Dito.js Admin**, a
Vue.js library that can be used to build views and forms for administration of
the Dito.js models in a very efficient fashion.

Both components share the key philosophy of the Dito.js framework: The use of
declarative descriptions not only of the data structures themselves (the
models), but also of the way they are remotely interacted with (the
controllers), as well as the way they are edited (the admin views and forms).

This is then also the reason for the name _Dito.js_ itself:

> _Ditto_ originally comes from the Latin word _dictus_, "having been said," the
> past participle of the verb _dīcere_, "to say."
> https://www.thefreedictionary.com/ditto

Dito.js was developed at [Lineto](https://lineto.com/) by [Jürg
Lehni](http://juerglehni.com) and Pierre-Henri Toussaint, with contributions by
Jonathan Puckey, and was made available by Lineto in 2018 under the MIT license.

## Structuring a Dito.js Application

Unlike other frameworks, Dito.js is not opinionated about its folder structures
and file naming, and does not deduce any information from such structures. With
the exception of the creation of migration files, there aren't any generators
that automatically create files for you.

There is however a recommended way to structure a Dito.js application, by
dividing it into the following folder structure:

- `src/server`: This folder contains the Dito.js Server app, along with all
  models and controllers in sub-folders:
  - `src/server/app.js`: The Dito.js application and its adapters, exported for the server and CLI scripts.
  - `src/server/models`: The place for the model classes.
  - `src/server/controllers`: The place for the controllers.
- `src/admin`: This folder contains a declarations of all admin views and forms
- `config`: The application configuration files.
- `migrations`: The folder holding all migration files.
- `seeds`: The folder holding all seeds files.

This structure will be explained in more detail in the documentation of each
these aspects separately:

- [Configuration](docs/guide/server/configuration.md)
- [Application](docs/guide/server/application.md)
- [Models](docs/guide/server/models.md)
- [Controllers](docs/guide/server/controllers.md)
- [Migrations](docs/guide/server/database.md#migrations)
- [Seeds](docs/guide/server/database.md#seeds)
- [Admin](docs/guide/admin/index.md)
- [Upgrading to 4.x](docs/upgrading-to-4.x.md)
- [Upgrading to 5.x](docs/upgrading-to-5.x.md)
- [Upgrading to 6.x](docs/upgrading-to-6.x.md)
- [Upgrading to 7.x](docs/upgrading-to-7.x.md)
- [Upgrading to 8.x](docs/upgrading-to-8.x.md)
- [Upgrading to 9.x](docs/upgrading-to-9.x.md)

The [documentation](docs/index.md) covers everything else: guides, recipes
and the API reference.

## Setting up `package.json` for a Dito.js Application

Dito.js server comes with its own CLI program, but it is rare to call it
directly: Normally you simply set up a set of `package.json` scripts through
which a selection of predefined tasks are executed:

```json
"scripts": {
  "console": "dito console src/server/app.js",
  "db:seed": "dito db:seed src/server/app.js",
  "db:create_migration": "dito db:create_migration src/server/app.js",
  "db:migrate": "dito db:migrate src/server/app.js",
  "db:rollback": "dito db:rollback src/server/app.js",
  "db:reset": "dito db:reset src/server/app.js",
  "db:unlock": "dito db:unlock src/server/app.js"
}
```

Note that each of these scripts takes the path to the module exporting the
Dito.js `Application` instance, as specified above.
Here is a brief description of each script's purpose:

- `pnpm run console`: Starts an interactive Read-Eval-Print-Loop console in which
  all Dito.js models can be directly used.
- `pnpm run db:seed`: Seeds the configured database with the data provided in
  `seeds`. See [Seeds](docs/guide/server/database.md#seeds) for more information.
- `pnpm run db:create_migration`: Creates migration files for the specified models.
  See [Migrations](docs/guide/server/database.md) for more information.
- `pnpm run db:migrate`: Migrates to the latest state of migrations.
  See [Migrations](docs/guide/server/database.md) for more information.
- `pnpm run db:rollback`: Rolls back the last batch of applied migrations.
  See [Migrations](docs/guide/server/database.md) for more information.
- `pnpm run db:reset`: Resets the database by rolling back all applied migrations,
  and then reapplying all available migrations.
  See [Migrations](docs/guide/server/database.md) for more information.
- `pnpm run db:unlock`: Frees the lock of the migrations table after an aborted
  migration.

## Releasing Dito.js

Releases are versioned locally and published to npm by GitHub Actions:

```sh
pnpm release patch # or minor, major, or a version like 8.1.0
```

This runs [`scripts/release.ts`](scripts/release.ts), which sets the version in
the root `package.json` and in all packages, collects the changelog, commits
them as `vX.Y.Z`, tags the commit and pushes both. The pushed tag starts the
[Publish workflow](.github/workflows/publish.yml), which builds the packages and
publishes them through npm's trusted publishing, without npm tokens or
logins. Only repository admins can create `v*` tags. It publishes only the
versions that aren't on npm yet, so a release that failed partway is finished by
rerunning it, or with `gh workflow run publish.yml -f tag=vX.Y.Z`. It then
creates the GitHub release of the tag, with the version's section of
`CHANGELOG.md` as its notes, so the section needs to be named after the version
before releasing.

All packages are always released together, also the ones that didn't change,
so their versions stay in sync and each package's trusted publisher on npm is
used with every release: npm lets trusted publisher configurations that are
never used expire.
