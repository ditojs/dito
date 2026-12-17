### Behaviour changes

- **objection:** The `maxSize` of an asset also limits the size of its
  uploads through `defineUploads()`, unless `limits.fileSize` is set: larger
  files respond with 413 where they were stored before.
- **objection:** Uploads take files only: requests with other form fields
  answer 400, unless the upload's `limits` set a number of `fields`.
