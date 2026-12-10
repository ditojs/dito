### Fixes

- **server:** `dito db:find_orphaned_files` sets up the storages before it lists their files, so it works with S3 storages instead of failing with `Cannot read properties of null (reading 'ListObjectsV2')`.
