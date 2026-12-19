### Behaviour changes

- **build:** `sass` is `^2.1.0`, which compiles the styles of apps' admins
  unless they bring their own `sass` or `sass-embedded`. Sass 2 removes `/` as
  division outside `calc()` (use `math.div()`), the global color functions
  such as `lighten()`, `darken()` and `transparentize()` with their
  `sass:color` equivalents, `@elseif` and `meta.feature-exists()`, see its
  [changelog](https://github.com/sass/dart-sass/blob/main/CHANGELOG.md#200).
