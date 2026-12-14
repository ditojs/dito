### Behaviour changes

- **admin:** The types of `DitoAdmin` and its context come from the sources:
  - `DitoAdmin` is no longer generic, and its `el`, `api`, `options`,
    `context` and `app` are readonly.
  - `admin.api` and `context.api` have their defaults filled in, e.g.
    `locale` and `request` are no longer optional.
  - `AdminContext` and its `session` are classes, which can't be built as
    plain objects, e.g. as mocks.
