### Behaviour changes

- **server, auth, objection:** The peer dependency `hono` is `^5.0.3`, so apps
  update `hono` to 5. Apps that import from `hono` themselves check its
  [migration guide](https://github.com/honojs/hono/blob/main/docs/MIGRATION.md).
- **admin:** Its optional peer `hono` takes `^4.13.14 || ^5.0.3`.
