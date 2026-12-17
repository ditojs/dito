### Behaviour changes

- **objection:** `allowScope` of model controllers and relations is `false`
  by default: requests only use the scopes that a controller lists, where all
  scopes of the model were allowed. Scopes that aren't listed answer 400.
