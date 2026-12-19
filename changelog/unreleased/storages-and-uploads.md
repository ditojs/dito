### Behaviour changes

- **app, objection:** `readDimensions` and `readColorProfile` also read
  attributes of imported, copied, created and replaced files
  (`storage.addFile()` accepts the asset config), see
  [Uploads](../../docs/upgrading-to-8.x.md#uploads).
- **app:** `readFile()`, `listKeys()` and `listFiles()` throw `AssetError` on
  storages that don't implement them instead of resolving to `undefined`.
- **objection:** `defineUploads()` enforces each asset's `maxSize` and
  `maxFiles` (default 100, responding with 413), accepts files only (other form
  fields answer 400), and removes multer options and
  `Storage#getUploadHandler()`.
