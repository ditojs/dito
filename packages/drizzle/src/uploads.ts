import { defineMixin, type Actions, type Authorize } from '@ditojs/server'
import { createUploadActions } from '@ditojs/app/internal'
import type { DrizzleAdapter } from './adapter.ts'
import type { AssetFieldConfig } from './types.ts'

export interface UploadDefinition extends AssetFieldConfig {
  // By default, the setting of the controller.
  authorize?: Authorize
  // The most files of one request, by default 100.
  maxFiles?: number
}

// The actions that store the files of upload components, for a controller's
// `mixins`. `uploads` are keyed by data path, as the `assets` of models, and
// support the wildcards `*` and `**`.
export function defineUploads(
  adapter: DrizzleAdapter,
  uploads: Record<string, UploadDefinition>
) {
  return defineMixin({
    actions: createUploadActions(adapter, uploads) as Actions
  })
}
