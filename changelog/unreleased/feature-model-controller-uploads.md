### New

- **objection:** `defineModelController()` accepts `uploads: true` (all assets
  of the model) or an object using the same keys as the model's `assets` (data
  paths, wildcards included, with `true` or overrides of `maxSize`, `maxFiles`
  and `authorize`). `defineUploads()` remains for controllers without a model.
