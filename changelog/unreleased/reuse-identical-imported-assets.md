### Fixes

- **objection:** Unsigned foreign imports of a file that is already stored under
  the same key in the same storage now reuse the existing asset when the bytes
  are identical, instead of storing a duplicate under a new key.
