### Behaviour changes

- **server:** Errors with a `status` below 500 but without `expose`, such as
  those of requests to other services, answer with the generic message of their
  status instead of their own. Throw an `HttpError` or a `ResponseError`, or set
  `expose: true`, for messages that clients should see, see
  [Plain errors](docs/guide/server/errors.md#plain-errors).
