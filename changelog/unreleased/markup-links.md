### Behaviour changes

- **admin:** `markup` fields only keep links to addresses that TipTap allows:
  relative ones, `http:`, `https:`, `mailto:`, `tel:` and a few more. Links to
  others, e.g. with custom schemes, and links without an address are shown as
  text, and are stored as text once the field is edited.
- **admin:** `login.redirectAfterLogin` only opens `http:` and `https:`
  addresses, relative ones included. With anything else, the views load as
  usual.
- **admin:** `api.resources.member()` encodes `/`, `\`, `?` and `#` in ids, so
  that they stay in one segment of the URL.

### Fixes

- **admin:** `options.group` works with groups named like properties of objects,
  e.g. `constructor`.
