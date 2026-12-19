### Behaviour changes

- **app:** `allowedImports` matches import URLs in their canonical form, so
  encoded `..` and `\` can't step outside a pattern; hosts are lowercased, and a
  pattern for a bare origin needs its trailing slash.
- **app:** Disk storages with `nestedFolders` reject keys that are shorter than
  2 characters or contain `/` or `\`.
- **app:** S3 uploads without a type from the client are examined for their
  type up to 8 MB; longer files without a detected type are stored as
  `application/octet-stream`.

### Fixes

- **objection:** Text filters qualify their columns with the table of the model
  on databases other than PostgreSQL too.
- **objection:** Graph writes validate the passwords of users, which they
  stored unvalidated.
- **objection:** `order=#id` and `order=#ref` answer 400 instead of 500, and
  omitted properties stay omitted on cloned queries and with `range()`.
- **objection:** `dito db:create_migration` uses the `tableName` of related
  models and escapes string defaults.
- **app:** Uploads that the client aborts no longer hang, file names keep only
  safe extensions in their keys, and `AssetFile` reads typed arrays other than
  `Uint8Array` correctly.
- **utils:** `setValueAtDataPath()`, `getValueAtDataPath()` and
  `mergeDeeply()` ignore `__proto__`, which could change the prototype of all
  objects.
