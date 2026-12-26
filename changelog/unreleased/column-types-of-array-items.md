### Behaviour changes

- **drizzle:** Rules with `items` or `tuple` for Postgres array columns also
  check what the column says about each item: its type, format, allowed values
  and length. What the rule sets itself takes precedence. Before, invalid items
  were refused by the database, or saved where it takes or converts them, such as
  other values than those of an `enum`.

  Rules for items that are lists themselves need `type: 'array'` or `items` if
  the column is declared as `array().array()`, which Drizzle takes for a single
  list. Better declare such columns as `array('[][]')`.

### Fixes

- **drizzle:** Lists within lists are checked by what their column says, if it is
  declared as `array('[][]')`. Without a rule, they were refused.
