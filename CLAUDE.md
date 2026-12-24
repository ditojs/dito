# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Architecture Overview

Dito.js is a declarative web framework with two main components: **Dito.js Server** (API-driven development with Hono/Objection.js) and **Dito.js Admin** (Vue.js admin interface). This is a monorepo managed by pnpm workspaces.

## Package Structure

- **packages/app/**: Application with config, logger, storages, services and the
  `dito` CLI
- **packages/server/**: HTTP server on Hono, with controllers and actions
- **packages/objection/**: Models, their controllers and uploads, on
  Objection.js
- **packages/schema/**: The keywords of model schemas, their types and their
  conversion to Zod
- **packages/auth/**: Users, sessions, passkeys and TOTP
- **packages/drizzle/**: Models and their controllers on Drizzle ORM, in
  development
- **packages/admin/**: Vue.js admin interface with forms, types, and schema components
- **packages/ui/**: Shared Vue.js UI components and styles
- **packages/utils/**: Utility functions for arrays, objects, strings, dates, etc.
- **packages/build/**: Shared build configuration

## Common Commands

### Development

```bash
# Install dependencies and build all packages
pnpm install
pnpm run build

# Watch mode for all packages, rebuilding their `dist/` (development builds).
# The workspace runs the sources through the `@ditojs/source` condition. In
# apps that link a dito checkout, the admin's dev server does so too, while
# production builds load `dist/`, and so does Node unless it's given the
# condition, see `nodeOptions` in `pnpm-workspace.yaml`.
pnpm run watch

# Build specific package
cd packages/admin && pnpm run build
cd packages/ui && pnpm run build
```

### Testing

```bash
# Run all tests
pnpm test

# Tests use Vitest with globals enabled

# Run the tests of the Drizzle package on SQLite or MySQL instead of Postgres.
# With the URL alone, `mysql.test.ts` runs along with the tests on the others:
DITO_TEST_DB=sqlite pnpm exec vitest --run packages/drizzle
docker run -d --rm --name dito-mysql -e MYSQL_ROOT_PASSWORD=dito -p 3306:3306 mysql:8.4
export DITO_TEST_MYSQL_URL='mysql://root:dito@127.0.0.1:3306?allowPublicKeyRetrieval=true'
DITO_TEST_DB=mysql pnpm exec vitest --run packages/drizzle

# Screenshot tests of the admin's styling, rendered in the browser of the
# Playwright Docker image (Docker needs to run). Run them before and after
# changing styles, and update the baselines when changes are intended.
pnpm -C tests screenshots
pnpm -C tests screenshots --update-snapshots

# Or let CI render them: the label `update screenshots` on a pull request
# uploads changed baselines, see `.github/workflows/screenshots-update.yml`.
gh run download <run-id> -n screenshot-baselines -D .

# Start the app of an e2e scenario (a directory in tests/e2e) as its tests do,
# with the data of its `beforeEach`, at http://localhost:8080/admin/ until
# Ctrl+C. Scenarios with `api.users` log in with their own users, e.g. `ada`
# / `open sesame` in `account`, the others are logged in by a stubbed session.
# Without a name, it lists the scenarios.
pnpm -C tests serve account --port 8080
```

### Linting & Code Quality

```bash
# Build, then run linters, types and type tests in parallel, as a quick local
# check: the type tests read admin's built declarations, as apps do. The full
# suites (coverage, e2e, screenshots) run on CI.
pnpm run check

# Run all linters
pnpm run lint

# Fix linting issues
pnpm run lint:fix

# Individual linters
pnpm run eslint
pnpm run stylelint
pnpm run prettier   # Prettier with prettier-plugin-penere
```

### Package Management

```bash
# Run command across all packages
pnpm -r run <command>

# Clean all dist directories
pnpm run clean
```

## Key Technologies

- **Server**: Hono, Objection.js, Knex.js, AJV and Zod schema validation
- **Admin/UI**: Vue 3, Vite, TipTap (rich text), Vue Router
- **Database**: Objection.js ORM with Knex.js query builder
- **Build**: Vite for frontend packages, ESLint + Stylelint + Prettier (with prettier-plugin-penere)

## Code Conventions

- **Code style**: follow the `dito-code-style` skill in
  `.claude/skills/dito-code-style/SKILL.md`
- **80 character line limit** enforced by ESLint
- **PascalCase** for Vue components
- **camelCase** for props and variables
- **kebab-case** for Vue slots
- **Acronyms are words** in dito's own names: `getResourceUrl`, `formatJson`,
  `ApiConfig`, `HttpMethod`. Uppercase only where an external name fixes it:
  product names (`isPostgreSQL`), platform and library APIs (`toJSON`,
  `HTMLElement`, `VNode`)
- Vue attribute hyphenation disabled (use camelCase)
- Pug templates supported in Vue files
- ESM modules throughout (type: "module")

## CSS Architecture

Dito Admin and UI packages use strict BEM methodology:

### Naming Convention

- **Blocks**: `.dito-[block]` (e.g., `.dito-button`, `.dito-table`)
- **Elements**: `.dito-[block]__[element]` (e.g., `.dito-label__prefix`)
- **Modifiers**: `.dito-[block]--[modifier]` (e.g., `.dito-buttons--large`)

### State Representation

State is always represented through block-specific modifiers:

- `.dito-menu__link--active` (not `.dito-active`)
- `.dito-pulldown--open` (not `.dito-open`)
- `.dito-container--disabled` (not `.dito-disabled`)
- `.dito-input--focus` (not `.dito-focus`)
- `.dito-button--selected` (not `.dito-selected`)

### Utilities (Exceptions to BEM)

Only these classes remain as utilities:

- `.dito-scroll`, `.dito-scroll-parent` - Scroll container infrastructure
- `.dito-layout--vertical`, `.dito-layout--horizontal` - Layout direction

**Why these remain as utilities:**

- Same behavior everywhere (no per-block overrides or variations)
- Well-defined contracts (infrastructure patterns)
- Single responsibility (manage specific cross-cutting concerns)
- No coupling or specificity issues

All other styling uses strict BEM. No shared utilities with overrides.

### Schema-Driven Classes

Schema values map to CSS modifiers programmatically:

- `layout: 'horizontal'` → `.dito-layout--horizontal`
- `padding: 'nested'` → `.dito-pane--padding-nested`
- Column names → `.dito-column--{name}`, `.dito-cell--{name}`

### Component Width Modifiers

Width/flex behavior is block-specific:

- `.dito-component--fill`, `.dito-component--grow`, `.dito-component--shrink`
- `.dito-label--fill`, `.dito-label--grow`, `.dito-label--shrink`
- `.dito-select--fill`

Managed via `getLayoutClasses(prefix)` helper method in DitoContainer.

## Application Structure (for Dito.js projects)

When building applications with this framework:

```
src/
├── server/           # Server application
│   ├── models/       # Model classes
│   └── controllers/  # Controller classes
├── admin/           # Admin view declarations
└── config/          # Configuration files
migrations/          # Database migrations
seeds/              # Database seeds
```

## Development Notes

- Uses pnpm with workspaces
- Peer dependencies follow the rule in `scripts/sync-peers.ts`: admin and UI
  declare every package their code imports at runtime as a peer, the server
  only `knex`, `objection` and optional ones like the AWS SDK, the schema
  only `zod`; required peers
  are mirrored in `devDependencies`, types-only packages are `dependencies`
- Every pull request that changes what apps see adds its changelog entries in
  a file of its own in `changelog/unreleased/`, not in `CHANGELOG.md`, see its
  README; the release collects them. CI checks it
- Husky for pre-commit hooks with lint-staged
- TypeScript definitions available for all packages
- Supports linking to local Objection.js/Knex.js for development
- Admin package uses Vite for bundling with Vue 3 + TypeScript support
