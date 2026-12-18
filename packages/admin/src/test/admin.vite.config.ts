import os from 'node:os'
import path from 'node:path'
import { defineAdminViteConfig } from '../vite/index.ts'

// The config of the development tests, which `createAdmin()` loads by its path
// with the mode `development`.
export default defineAdminViteConfig({
  root: path.join(import.meta.dirname, 'admin-app'),
  base: '/admin',
  cacheDir: path.join(os.tmpdir(), `dito-admin-vite-${process.pid}`),
  logLevel: 'silent'
})
