### Fixes

- **objection:** Assets whose file content is replaced store its new `size`
  also without `readDimensions` or `readColorProfile`, so files that reuse
  the asset no longer take the old one.
