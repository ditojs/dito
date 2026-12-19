### Behaviour changes

- **schema:** `discriminator: 'kind'` replaces `by: 'kind'` as the tag of
  `variants`.
- **schema:** The format `date-time` is `datetime`, and `format: 'password'`
  is `type: 'password'`, also in the admin's `properties`. `iso-time`, `empty`
  and `decimals: '*'` are gone, see
  [Validation](../../docs/upgrading-to-8.x.md#validation).
- **admin:** Times of day in `properties` of forms have `format: 'time'`
  instead of `format: 'iso-time'`, without a zone.

### New

- **schema:** `pattern` and the pattern of `keys` take `RegExp` objects with
  their flags, also in the admin's `pattern`.
