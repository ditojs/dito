### Behaviour changes

- **auth:** Locked TOTP and backup codes answer 429 with a `Retry-After` header
  instead of 400.
