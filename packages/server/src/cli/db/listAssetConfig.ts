import { formatJson } from '../../utils/json.ts'
import type { Application } from '../../app/Application.ts'

export async function listAssetConfig(app: Application, ...args: string[]) {
  const assetConfig = app.getAssetConfig({
    models: args.length > 0 ? args : Object.keys(app.models),
    normalizeDbNames: true
  })
  console.info(formatJson(assetConfig))
  return true
}
