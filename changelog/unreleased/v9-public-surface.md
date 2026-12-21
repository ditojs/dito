### Behaviour changes

- **app, objection, drizzle:** Unsigned foreign asset imports whose key collides
  with an existing asset are always re-fetched under a new key instead of
  reusing the stored asset.
- **drizzle:** Non-owned `relate` and `unrelate` relation actions now save
  through `patchRecord()`, running model validation, lifecycle hooks, and
  version checks.

### Fixes

- **app:** `dito db:seed` skips `.d.ts` declaration files in `seeds/`.
