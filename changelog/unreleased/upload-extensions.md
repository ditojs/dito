### New

- **app, server, objection, drizzle:** `extensions` in the `assets` of models
  and the `uploads` of controllers sets the allowed file extensions, e.g.
  `cover: { storage: 'covers', extensions: ['jpg', 'png'] }`. Uploads of other
  files answer 415, saves that add them fail, and files are stored with the
  type of their extension. See
  [`static assets`](docs/api/server/model.md#static-assets).
