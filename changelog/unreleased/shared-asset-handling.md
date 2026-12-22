### Behaviour changes

- **server:** Renamed the `Adapter` interface to `ApiAdapter`.
- **app:** Untrusted keyless files at asset paths now throw `AssetError`
  (`Invalid asset file`) instead of `Invalid asset signature` or
  `Invalid asset key` in both Objection and Drizzle.
- **drizzle:** Keyless values at asset paths are now rejected by the asset check
  (`AssetError`) instead of a schema error on `key`.
- **objection:** `addForeignAssets()` now skips unknown files without `data`
  or `url` and files pointing at the target storage's own URL, so model saves
  reject released assets with `Unable to reference released asset` instead of
  `Unable to import asset from foreign source`.
- **objection:** `stop()` now returns a promise that awaits any in-flight
  expired-record cleanup.

### Fixes

- **app:** Non-object values at asset paths now throw an `AssetError`
  (`Invalid asset file`) instead of a `TypeError`.
- **objection:** `addForeignAssets()` now enforces `maxSize` on inline
  `file.data` imports, throws `AssetError` (`Unknown storage`) when copying from
  a missing source storage, and cancels response bodies on failed or oversized
  fetches.
- **objection:** Expired-record cleanup now skips interval ticks while a
  previous run is still in progress.
- **drizzle:** Unsigned foreign imports of a file already stored under the same
  key in the same storage now reuse the existing asset when the bytes are
  identical, `addForeignAssets()` replaces claimed file attributes (such as
  `width` or `profile`) with those of the stored file and drops any client
  `signature`, and keyless or invalid values at free-form JSON asset paths are
  rejected instead of skipped.
