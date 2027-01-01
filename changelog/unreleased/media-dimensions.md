### Behaviour changes

- **app:** Empty strings in `app.keys` throw an error when the application is
  created. Set a secret, or leave `app.keys` out in development.

### Fixes

- **app:** Invalid and incomplete MP4 and MOV files are stored without
  dimensions with `readDimensions`, and the dimensions after boxes with a 64-bit
  size are found.
- **app:** The dimensions of PNM images are only read from the first 4 KB.
- **app:** Uploads with `readDimensions` or `readColorProfile` take less time
  when they arrive in many small chunks.
