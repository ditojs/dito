### Fixes

- **schema:** The types of `keywords` tell that their messages are functions of the setting, except the string of `_enum`, so `keywords.minItems.message(2)` needs no cast.
- **utils:** The types of `parseDataPath()` accept `null` and `undefined`, for which it returns `undefined`.
