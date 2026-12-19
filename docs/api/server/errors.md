# Errors

```js
import { ResponseError, NotFoundError } from '@ditojs/app'
import { DatabaseError, ModelError } from '@ditojs/objection'
```

The errors of `@ditojs/app` (`ResponseError`, `AssetError`,
`AuthenticationError`, `AuthorizationError`, `NotFoundError`,
`NotImplementedError` and `ValidationError`) and `@ditojs/objection`
(`DatabaseError`, `GraphError`, `ModelError`, `QueryBuilderError` and
`RelationError`) extend `ResponseError`. In an API, they respond with their
`status`, and with their message and data as JSON: `@ditojs/server` converts
them, and the adapter of `createObjectionAdapter(app)` the errors of the
database. A model validation error, e.g. for an empty
`title`:

```json
{
  "type": "ModelValidation",
  "message": "The provided data for the Book model is not valid",
  "status": 400,
  "errors": {
    "title": [{ "message": "is required", "keyword": "custom" }]
  }
}
```

Other errors respond with their `status` or 500, and with the message of that
status: throw a `ResponseError` for messages meant for clients. See
[Errors](../../guide/server/errors.md) for how to throw and handle them.
[`HttpError`](controllers.md#httperror) and
[`createValidationError()`](controllers.md#createvalidationerror) of
`@ditojs/server` are described in [Controllers](controllers.md).

| Class                                         | Status        | Default message             |
| --------------------------------------------- | ------------- | --------------------------- |
| [`ResponseError`](#responseerror)             | 500           | `'Response error'`          |
| [`AssetError`](#asseterror)                   | 400           | `'Asset error'`             |
| [`AuthenticationError`](#authenticationerror) | 401           | `'Authentication error'`    |
| [`AuthorizationError`](#authorizationerror)   | 401           | `'Unauthorized Access'`     |
| [`DatabaseError`](#databaseerror)             | 400, 409, 500 | The wrapped error's message |
| [`GraphError`](#grapherror)                   | 400           | `'Graph error'`             |
| [`ModelError`](#modelerror)                   | 400           | `"Model '<name>': <error>"` |
| [`NotFoundError`](#notfounderror)             | 404           | `'Not-found error'`         |
| [`NotImplementedError`](#notimplementederror) | 501           | `'Method not implemented'`  |
| [`QueryBuilderError`](#querybuildererror)     | 400           | `'Query-builder error'`     |
| [`RelationError`](#relationerror)             | 400           | `'Relation error'`          |
| [`ValidationError`](#validationerror)         | 400           | `'Validation error'`        |

## ResponseError

```js
new ResponseError(error?, defaults?, overrides?)
```

The base class of all errors sent as responses.

#### Parameters

| Name        | Type                        | Description                                                                                                                 |
| ----------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `error`     | `string \| object \| Error` | A message, an object with `message`, `status`, `cause` and further data, or an error to wrap.                               |
| `defaults`  | `{ message?, status?, … }`  | Values that `error` doesn't provide. Default: `{ message: 'Response error', status: 500 }`, replaced as a whole when given. |
| `overrides` | `object`                    | Values that replace those of `error`, e.g. `message` or `stack`.                                                            |

`error`, `defaults` and `overrides` are merged in this order:

- A string becomes `message`.
- A wrapped `Error` contributes its `message`, its `toJSON()` data, and its
  `status` and `code` when set; it becomes the `cause`.
- `message`, `status`, `expose`, `stack` and `cause` are taken out; all other
  properties become `data`.

#### Properties

| Name      | Type                  | Description                                                                                                                                   |
| --------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `message` | `string`              | The message.                                                                                                                                  |
| `status`  | `number`              | The HTTP status.                                                                                                                              |
| `expose`  | `boolean`             | `status < 500` by default, `false` keeps message and data out of the response, see [Plain errors](../../guide/server/errors.md#plain-errors). |
| `data`    | `object \| undefined` | Additional data sent with the response, e.g. `code` or `errors`.                                                                              |
| `cause`   | `unknown`             | The wrapped error.                                                                                                                            |

### toJSON()

```js
const body = error.toJSON()
```

Returns `object`: `{ message, ...data }`.

#### Example

```js
throw new ResponseError('The book is checked out', { status: 409 })

throw new ResponseError({
  message: 'The book is checked out',
  status: 409,
  code: 'checked_out',
  bookId: book.id
})
// Responds 409 with { bookId, message, status: 409, code: 'checked_out' }
```

Application errors can extend it with their own defaults:

```js
class ConflictError extends ResponseError {
  constructor(error) {
    super(error, { message: 'Conflict', status: 409 })
  }
}
```

The subclasses below take one argument, `error`, as `ResponseError` does,
unless noted otherwise. A `status` in `error` replaces the default status.

## AssetError

```js
new AssetError(error?)
```

400. Invalid asset files, e.g. unsigned files from sources not in
     `allowedImports`, see [`convertAssetFile()`](storage.md#convertassetfile).

## AuthenticationError

```js
new AuthenticationError(error?)
```

401. Failed authentication, e.g. invalid login credentials.

## AuthorizationError

```js
new AuthorizationError(error?)
```

401. Denied access.

## DatabaseError

```js
new DatabaseError(error, overrides?)
```

Wraps Objection database errors, with their message. `data.type` is the
class name of the wrapped error, `cause` its native driver error. Errors with
status 500 or higher set `expose: false`: their message is only logged.

| Wrapped error                                                                         | Status |
| ------------------------------------------------------------------------------------- | ------ |
| `CheckViolationError`, `NotNullViolationError`, `DataError`                           | 400    |
| `ConstraintViolationError` (incl. `UniqueViolationError`, `ForeignKeyViolationError`) | 409    |
| other `DBError`                                                                       | 500    |
| any other error                                                                       | 400    |

#### Parameters

| Name        | Type      | Description                 |
| ----------- | --------- | --------------------------- |
| `error`     | `DBError` | The Objection error.        |
| `overrides` | `object`  | E.g. `{ message, status }`. |

Models convert database errors of their queries with
[`adapter.createDatabaseError()`](adapter.md#createdatabaseerror), which
removes the SQL from the message and keeps it as `data.sql` when
`log.errors.sql` of the adapter is set.

## GraphError

```js
new GraphError(error?)
```

400. Invalid graphs, e.g. Objection's `InvalidGraph` errors or unsupported
     graph control properties in the data.

## ModelError

```js
new ModelError(model, error)
```

400. Errors in the definition of a model. The message is prefixed with the
     model's class name.

#### Parameters

| Name    | Type                    | Description             |
| ------- | ----------------------- | ----------------------- |
| `model` | `Model \| Class<Model>` | The model or its class. |
| `error` | `string`                | The message.            |

#### Example

```js
new ModelError(Book, 'Invalid shelf') // "Model 'Book': Invalid shelf"
```

## NotFoundError

```js
new NotFoundError(error?)
```

404. Missing models, e.g. from `throwIfNotFound()`.

## NotImplementedError

```js
new NotImplementedError(error?)
```

501. Functionality that isn't implemented.

## QueryBuilderError

```js
new QueryBuilderError(error?)
```

400. Invalid queries, e.g. invalid `range`, `order` or `filter` query
     parameters, or filters and parameters that aren't allowed.

## RelationError

```js
new RelationError(error?)
```

400. Invalid relation definitions and relation expressions. Mentions of
     `relationMappings` in wrapped Objection errors are replaced with `relations`.

## ValidationError

```js
new ValidationError(error?)
```

400. Invalid data that the app's own code reports. Dito.js throws it only for
     a `hash` that untrusted data sets on a user, with the type
     `'BodyValidation'`. Models, filters and actions throw the error of
     [`createValidationError()`](controllers.md#createvalidationerror) instead,
     see [Model validation](validation.md#errors). With `data`:

| Property | Description                                  |
| -------- | -------------------------------------------- |
| `type`   | What was validated, e.g. `'BodyValidation'`. |
| `errors` | Errors by data path.                         |

#### Example

```js
throw new ValidationError({
  type: 'BookValidation',
  message: 'The book is invalid',
  errors: {
    isbn: [
      { message: 'needs to be an ISBN-13', keyword: 'isbn' }
    ]
  }
})
```
