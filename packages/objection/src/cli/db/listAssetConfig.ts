import { formatJson } from '../../utils/json.ts'
import type { ObjectionAdapter } from '../../ObjectionAdapter.ts'

export async function listAssetConfig(
  adapter: ObjectionAdapter,
  ...args: string[]
) {
  const assetConfig = adapter.getAssetConfig({
    models: args.length > 0 ? args : Object.keys(adapter.models),
    normalizeDbNames: true
  })
  console.info(formatJson(assetConfig))
  return true
}
