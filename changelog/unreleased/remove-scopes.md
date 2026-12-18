### New

- **objection:** `find(shape)` of the query builder and of models applies a
  shape, plain data, to any query, see
  [Shapes](docs/guide/server/queries.md#shapes). It replaces `find(params)`.

### Behaviour changes

- **objection:** Scopes and modifiers of models are removed, with
  `static scopes` and `modifiers` of the definitions, `withScope()`,
  `applyScope()`, `clearWithScope()`, `ignoreScope()`, graph scopes, the
  `default` scope, `getScope()`, `hasScope()`, `getModifiers()` and the
  modifier prefixes `^`, `!`, `~` and `*`. Use shapes: see the
  [upgrade guide](docs/upgrading-to-8.x.md#queries).
- **objection:** `QueryParameters` and `allowParam` are removed, and the
  `scope` of relations and the object form of their `modify` and `filter`.
  Relations take a function, or a shape in `with`.
- **objection:** The `sessionScope` option of `UserMixin` and the scope
  `timestamped` of `TimestampedMixin` are removed.
