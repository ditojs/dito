import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { expect } from '@playwright/test'
import { serveStatic } from '@hono/node-server/serve-static'
import { test as base } from '../../utils/browser-errors.js'
import { defineUploads } from '@ditojs/objection'
import { AssetModel } from '@ditojs/objection'
import {
  defineScenarioController,
  startScenario
} from '../../utils/fixture-app.js'
import { AssetWidget } from './models/AssetWidget.js'
import { NestedAssetWidget } from './models/NestedAssetWidget.js'

// AssetModel is created via a mixin and has an empty `.name`, so we extend
// it to get a proper named class that Application.addModels() can register
// under the key 'Asset'.
export class Asset extends AssetModel {}

export { expect }
export { getInput, getContainer } from '../../utils/admin.js'

export const fixturesDir = path.resolve(import.meta.dirname, 'fixtures')

// Worker-scoped fixture: one app per worker, shared across all spec files
// in that worker, without the reset of `defineScenario()`, and with this
// scenario's storage config and file routes.
export const test = base.extend<{ url: string }, { workerUrl: string }>({
  workerUrl: [
    async ({}, use) => {
      const tmpDir = await fs.mkdtemp(
        path.join(os.tmpdir(), 'dito-e2e-uploads-')
      )
      // Kept as reference to add the HTTP import URL once the port is known.
      const allowedImports = [`file://${fixturesDir}/**`]
      const serveFiles = (mount: string, root: string) =>
        serveStatic({
          root,
          rewriteRequestPath: pathname => pathname.slice(mount.length)
        })
      try {
        const { app, url, stop } = await startScenario({
          dirname: import.meta.dirname,
          models: { AssetWidget, NestedAssetWidget, Asset },
          controllers: ({ app }) => [
            defineScenarioController({
              model: AssetWidget,
              path: 'asset-widgets',
              mixins: [defineUploads(app.adapter, AssetWidget.assets)]
            }),
            defineScenarioController({
              model: NestedAssetWidget,
              path: 'nested-asset-widgets',
              mixins: [defineUploads(app.adapter, NestedAssetWidget.assets)]
            })
          ],
          // Serve uploaded files at /uploads, fixture files at /fixtures
          // (for HTTP import tests).
          routes(hono) {
            hono.use('/uploads/*', serveFiles('/uploads', tmpDir))
            hono.use('/fixtures/*', serveFiles('/fixtures', fixturesDir))
          },
          config: {
            storages: {
              test: {
                type: 'disk',
                path: tmpDir,
                url: '/uploads',
                allowedImports
              }
            }
          },
          adapter: {
            assets: {
              deleteUnusedAfter: '0s',
              deleteUnsavedAfter: '24h'
            }
          }
        })

        // Update storage config with the actual port. Storage._getUrl()
        // requires an absolute base URL, with a trailing slash to keep its
        // path, and allowedImports uses the actual port for HTTP import tests
        // (B12).
        app.getStorage('test')!.url = `${url}/uploads/`
        allowedImports.push(`${url}/fixtures/**`)

        try {
          await use(url)
        } finally {
          await stop()
        }
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true })
      }
    },
    // As in `defineScenario()`, setting up takes as long as it takes:
    { scope: 'worker', timeout: 0 }
  ],

  url: async ({ workerUrl }, use) => {
    await use(workerUrl)
  }
})

/**
 * Upload a file via the server API and return its metadata. Used by server
 * and programmatic tests that don't need a browser.
 */
export async function uploadViaApi(url: string) {
  const filePath = path.resolve(fixturesDir, 'tiny.png')
  const fileBuffer = await fs.readFile(filePath)
  const file = new File([fileBuffer], 'tiny.png', { type: 'image/png' })
  const form = new FormData()
  form.append('files', file)

  const resp = await fetch(`${url}/api/asset-widgets/upload/files`, {
    method: 'POST',
    body: form
  })
  const body = await resp.json()
  return body[0]
}

/**
 * Temporarily suppress server error logging during a callback. Use this
 * around operations that are expected to trigger server errors (e.g.
 * invalid uploads, premature closes).
 */
export async function suppressErrors<T>(
  app: { off: Function; on: Function; logError: Function },
  fn: () => Promise<T>
): Promise<T> {
  const noop = () => {}
  app.off('error', app.logError)
  app.on('error', noop)
  try {
    return await fn()
  } finally {
    app.off('error', noop)
    app.on('error', app.logError)
  }
}

test.describe.configure({ mode: 'serial' })
