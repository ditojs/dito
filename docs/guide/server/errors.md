# Errors

When a request fails, Dito.js responds with the error's status, and with the
error as JSON:

```json
{ "message": "'Book' model with id 42 not found", "status": 404 }
```

The errors of `@ditojs/app` extend `ResponseError`, which carries the status and
the data to send. The [Errors API](../../api/server/errors.md) lists all error
classes. `@ditojs/server` turns them into the responses of an API, and the
adapter of `createObjectionAdapter(app)` the errors of the database. Controllers
can also throw the `HttpError` of `@ditojs/server`, see
[Controllers](controllers.md#errors).

## Throwing errors

Throw a `ResponseError`, or one of its subclasses, to respond with a status of
your choice:

```js
import { NotFoundError, ResponseError } from '@ditojs/app'

'post checkout': async ({ database, data: { bookId } }) => {
  const book = await Book.query(database).findById(bookId)
  if (!book) {
    throw new NotFoundError(`Book ${bookId} not found`)
  }
  if (book.stock === 0) {
    throw new ResponseError({
      message: 'The book is sold out',
      status: 409,
      code: 'sold_out',
      bookId
    })
  }
  // …
}
```

The first argument is a message, or an object with `message`, `status` and
further data. Everything besides `message`, `status` and `cause` is sent to
the client along with the message:

```json
{
  "bookId": 7,
  "message": "The book is sold out",
  "status": 409,
  "code": "sold_out"
}
```

Errors of your own extend `ResponseError` with their defaults:

```js
import { ResponseError } from '@ditojs/app'

export class SoldOutError extends ResponseError {
  constructor(error) {
    super(error, { message: 'The book is sold out', status: 409 })
  }
}
```

### Plain errors

Other errors, e.g. a plain `Error` or an error of a library, respond with
status 500, unless they have a `status` of their own. Their message may contain
internals such as hosts, paths or SQL, so it only goes to the log, and the
client receives a generic message:

```js
throw new Error('Stock service timed out')
// Responds 500 with { "message": "Internal Server Error", "status": 500 }
```

So throw a `ResponseError` for messages meant for clients. Other errors with a
`status` below 500 describe the request and send their message too. The
`expose` flag decides otherwise: errors with `expose: true` send their
message and data, and errors with `expose: false` send the generic message of
their status. A `ResponseError` sends its message and data below status 500,
and from 500 on only with `expose: true`.

## Error classes

Dito.js throws its own errors for invalid data (the error of
[`createValidationError()`](controllers.md#errors) and `ValidationError`, 400),
database errors (`DatabaseError`), missing models (`NotFoundError`, 404),
invalid query parameters, graphs and relations (`QueryBuilderError`,
`GraphError`, `RelationError`, 400), and invalid files (`AssetError`, 400).
The [Errors API](../../api/server/errors.md) lists all classes with their
status.

## Validation errors

Validation errors hold the errors of each invalid value, keyed by the data
path of the value, and a `type` that tells what was validated, e.g.
`'ModelValidation'` or `'FilterValidation'`:

```json
{
  "type": "ModelValidation",
  "message": "The provided data for the Order model is not valid",
  "status": 400,
  "errors": {
    "quantity": [{ "message": "must be 1 or more", "keyword": "too_small" }]
  }
}
```

The errors of the query and the body of actions have the same form, see
[Controllers](controllers.md#parameters).

The admin shows these errors next to the fields they belong to. See
[Validation](validation.md).

To report invalid data from your own code in the same format, throw a
`ValidationError` with `errors`:

```js
import { ValidationError } from '@ditojs/app'

throw new ValidationError({
  type: 'OrderValidation',
  message: 'The order is invalid',
  errors: {
    'lines/0/quantity': [
      { message: 'exceeds the stock', keyword: 'stock' }
    ]
  }
})
```

## Database errors

Errors of the database driver are wrapped in a `DatabaseError`. Its status
depends on the error: 400 for `CheckViolationError`, `NotNullViolationError`
and `DataError`, 409 for constraint violations such as
`UniqueViolationError` and `ForeignKeyViolationError`, and 500 for others.
`type` holds the name of Objection.js' error class:

```json
{
  "type": "UniqueViolationError",
  "message": "duplicate key value violates unique constraint …",
  "status": 409
}
```

The SQL query isn't sent, unless `log.errors.sql` is set in the options of
`createObjectionAdapter()`, see [Adapter](../../api/server/adapter.md#log).

## Logging

Errors of requests with a status of 500 or above, and those of other libraries
with a `status` but without `expose`, go to the `onError` option of
`createApi()` and `createHono()`, which logs them with `error()` of the
request's `logger` by default, and without one with `console.error()`, see
[Controllers](controllers.md#errors). To log them with the application's
logger, pass its `logError()`:

```js
createApi({
  controllers,
  adapter,
  onError: ({ error }) => app.logError(error)
})
```

The application emits the errors of its background work, e.g. failed file
removals, as `'error'` events, and logs them with `logError()`: errors with a
status below 500 at level `info`, others at `error`. `log.errors` in the
[configuration](configuration.md#keys) controls this.

To report these errors elsewhere, listen to the event, or override
`logError()` in a subclass of the application, see
[Application](application.md#events).
