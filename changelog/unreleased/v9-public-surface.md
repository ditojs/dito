### Behaviour changes

- **app, objection:** Unsigned foreign asset imports whose key collides
  with an existing asset are always re-fetched under a new key instead of
  reusing the stored asset.

### Fixes

- **app:** `dito db:seed` skips `.d.ts` declaration files in `seeds/`.
