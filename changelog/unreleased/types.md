### Behaviour changes

- **app, objection:** Published TypeScript declarations are generated from the
  sources; see [Types](../../docs/upgrading-to-8.x.md#types) for narrowed
  signatures on `Application`, `Storage`, `AssetFileObject` and `Model` (and
  `FromModel` mapping `'asset'` to `AssetFileObject`).

### New

- **server:** Export `ErrorContext`, `HttpErrorBody` and `HttpErrorOptions`.
- **objection:** Export `ModelDefinition`, `Relation`, `UserModelClass`,
  `Shape`, `ModelShapes`, `Where`, `ListOptions`, `RecordOptions` and
  `ValidateResult`.
- **auth:** Export `SessionValue`, `PasskeysOptions`, `TotpOptions` and
  `PasswordResetOptions`.
