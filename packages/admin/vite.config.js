import { defaultClientConditions } from 'vite'
import { defineViteConfig } from '@ditojs/build'

export default defineViteConfig({
  name: 'dito-admin',
  vue: true,
  css: true,
  // Resolve the workspace packages that build to `dist/` from their sources:
  resolve: { conditions: ['@ditojs/source', ...defaultClientConditions] }
})
