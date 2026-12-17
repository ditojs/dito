### Behaviour changes

- **app:** `readFile()`, `listKeys()` and `listFiles()` of a storage that
  doesn't implement them throw an `AssetError`, instead of resolving to
  `undefined`.
