### Behaviour changes

- **app:** The query parameters `range`, `limit` and `offset` only take whole
  numbers from 0: negative, fractional and empty values answer 400, where they
  answered 500 or were read as 0.
- **app:** The setup of a user model throws if it defines `hash` again without
  `hidden: true`, as that would send the hash to clients.
