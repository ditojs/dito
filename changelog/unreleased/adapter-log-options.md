### Behaviour changes

- **app, objection:** The log settings of the models move from the config of
  the application to the `log` option of `createObjectionAdapter()`, with the
  same keys: `sql`, `schema`, `relations`, `errors.sql` and `errors.json`.
  `config.log.silent` and `log: false` turn them off as before.
