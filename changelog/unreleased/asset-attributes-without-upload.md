### Behaviour changes

- **app:** `readDimensions` and `readColorProfile` of a model's `assets` also
  read `width`, `height` and `profile` of files that writes import, copy
  between storages, create in code or replace, instead of only those of
  uploads. `storage.addFile()` takes the asset's config for this, see
  [Uploads](docs/upgrading-to-8.x.md#uploads).
