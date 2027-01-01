### Behaviour changes

- **app, objection, drizzle:** Saving a file of a private storage in a field of
  another storage answers 400 instead of copying it. To copy one in server code,
  read it with `storage.readFile()` and save a new file with
  `AssetFile.create()`, see
  [Files of other storages](docs/guide/server/storages.md#files-of-other-storages).
  - Before you change the `storage` of a field away from a private one, move its
    files and their asset records, as saves no longer copy them over.
