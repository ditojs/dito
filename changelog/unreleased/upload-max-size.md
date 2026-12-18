### Behaviour changes

- **objection:** The `maxSize` of an asset also limits the size of its
  uploads through `defineUploads()`, and the new `maxFiles` their number in
  one request, by default 100: uploads over these limits respond with 413
  where they were stored before. Uploads no longer take `limits` and the
  other options of multer.
- **objection:** Uploads take files only: requests with other form fields
  answer 400.
