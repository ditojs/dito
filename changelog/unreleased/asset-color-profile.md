### New

- **server:** `readColorProfile` in a model's or controller's `assets` reads the
  color space of the ICC profile that uploaded JPEG and PNG images embed into
  the new `profile` of their file objects, e.g. `'gray'` or `'rgb'`, see
  [File objects](docs/guide/server/storages.md#file-objects).
- **server:** `storage.readFileAttributes(file, config)` reads `width`,
  `height` and `profile` of files that are already stored, see
  [`readFileAttributes()`](docs/api/server/storage.md#readfileattributes).
