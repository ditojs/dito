### Behaviour changes

- **server:** The package is written in TypeScript and ships JavaScript built
  into `dist/`, with its types still in `types/`. Imports of files in its `src/`
  folder no longer resolve; import from the package instead.
