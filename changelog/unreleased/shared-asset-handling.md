### Behaviour changes

- **server:** The interface `Adapter` is now called `ApiAdapter`.
- **app, objection, drizzle:** Files without a `key` from clients are rejected
  with `Invalid asset file`, instead of errors about their signature or key.
- **objection:** Saving a file that was released in the meantime fails with
  `Unable to reference released asset`, instead of
  `Unable to import asset from foreign source`.
- **objection:** `stop()` of the adapter returns a promise, which waits for a
  running cleanup of expired records.

### Fixes

- **app:** Values that aren't objects at asset paths respond with 400 instead
  of 500.
- **objection:** `maxSize` also applies to imported files with inline `data`.
- **objection:** The cleanup of expired records no longer starts while the last
  one is still running.
- **drizzle:** Imports reuse a stored file with the same key and content, take
  attributes such as `width` from the stored file instead of the client, and
  reject invalid files in free-form JSON.
