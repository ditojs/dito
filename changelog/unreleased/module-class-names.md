### Fixes

- **server:** Classes in module namespaces, as passed with `import * as models`, get back their names when bundlers rename them, e.g. `Admin$1` when Vite bundles the admin's config.
