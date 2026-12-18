### New

- **objection:** `validate()` of schemas can return a list of errors, each a
  message or `{ message, path }`, to report them at properties within its
  value: `[{ path: ['chapters', 0, 'pages'], message: 'must be positive' }]`.
