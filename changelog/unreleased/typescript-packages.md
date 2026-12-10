### Behaviour changes

- **utils, schema, router, build:** The packages are written in TypeScript and
  ship JavaScript built into `dist/`, with types generated from the sources.
  Imports of files in their `src/` or `types/` folders no longer resolve; import
  from the packages instead.

### New

- **router, build:** The packages come with TypeScript types.

### Fixes

- **utils:** The types of `deindent()` accept the strings of tagged templates,
  so ``deindent`…` `` type-checks.
