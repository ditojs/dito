### Behaviour changes

- **app:** A `ResponseError` with a status of 500 or above sends the generic
  message of its status, such as `Not Implemented` for `NotImplementedError`,
  unless it sets `expose: true`. Below 500 it sends its message and data as
  before.
