import { defaultClientConditions, mergeConfig } from 'vite'
import { defineViteConfig } from '@ditojs/build'

export default mergeConfig(
  defineViteConfig({
    name: 'dito-admin',
    vue: true,
    css: true,
    // Resolve the workspace packages that build to `dist/` from their sources:
    resolve: { conditions: ['@ditojs/source', ...defaultClientConditions] }
  }),
  // Keep the declarations of `vue-tsc` when `prepare` builds again on publish:
  { build: { emptyOutDir: false } }
)
