### Fixes

- **server:** In development, Vite pre-bundles installed Dito.js packages, so
  that the admin loads with fewer requests. Only packages linked from a checkout
  are still excluded, through `optimizeDeps.exclude`.
