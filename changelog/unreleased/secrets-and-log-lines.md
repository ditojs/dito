### Behaviour changes

- **auth:** `createUsers()` throws if one of its `secrets` is empty or missing,
  e.g. because an environment variable isn't set.

### Fixes

- **server:** The request log encodes control characters in the paths of its
  messages, so that each request stays on one line. The `path` field is
  unchanged.
