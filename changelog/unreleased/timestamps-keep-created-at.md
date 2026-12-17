### Behaviour changes

- **app:** Updates and patches of models with `TimestampedMixin` leave out a
  passed `createdAt`, as inserts replace it, so that clients can't change when
  a record was created. Code that has to set it writes it with knex.
