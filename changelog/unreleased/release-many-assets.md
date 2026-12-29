### Fixes

- **app:** Unused assets are deleted in batches. On SQLite with Drizzle, the
  deletion failed when there were more than a few hundred, and kept failing.
