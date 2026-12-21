import pico from 'picocolors'
import type { Application } from '../../app/Application.ts'
import type { AppRecountResult } from '../../adapters.ts'
import { extractAdapterArg, selectAdapters } from '../utils.ts'

export async function recountAssets(app: Application, ...args: string[]) {
  const { adapterName, rest } = extractAdapterArg(args)
  const adapters = selectAdapters(app, adapterName)
  await app.setup()
  const dryRun = rest.includes('--dry-run')

  const changedByKey = new Map<string, AppRecountResult['changed'][number]>()
  const missingByKey = new Map<string, AppRecountResult['missing'][number]>()
  const lostByKey = new Map<string, AppRecountResult['lost'][number]>()

  for (const [, adapter] of adapters) {
    if (!adapter.recountAssets) continue
    const { changed, missing, lost } = await adapter.recountAssets({ dryRun })
    for (const entry of changed) {
      if (!changedByKey.has(entry.asset.key)) {
        changedByKey.set(entry.asset.key, entry)
      }
    }
    for (const entry of missing) {
      if (!missingByKey.has(entry.key)) {
        missingByKey.set(entry.key, entry)
      }
    }
    for (const entry of lost) {
      if (!lostByKey.has(entry.key)) {
        lostByKey.set(entry.key, entry)
      }
    }
  }

  const changed = [...changedByKey.values()]
  const missing = [...missingByKey.values()]
  const lost = [...lostByKey.values()]

  for (const { asset, count } of changed) {
    console.info(
      `Asset ${
        pico.green(`'${asset.file.name}'`)
      } (${asset.key}): count ${asset.count} → ${count}`
    )
  }
  for (const { key, references } of missing) {
    console.info(
      `Asset ${
        pico.green(`'${references[0].file.name}'`)
      } (${key}): missing, ${references.length} references`
    )
  }
  for (const { key, references } of lost) {
    console.info(
      `Asset ${
        pico.red(`'${references[0].file.name}'`)
      } (${key}): lost from storage ${
        pico.red(`'${references[0].storage}'`)
      }, ${references.length} references: ${
        references
          .map(({ model, id, dataPath }) => `${model} ${id} ${dataPath}`)
          .join(', ')
      }`
    )
  }
  console.info(
    `${dryRun ? 'Would change' : 'Changed'} ${changed.length} counts, ${
      dryRun ? 'would create' : 'created'
    } ${missing.length} missing assets, found ${lost.length} lost files.`
  )
  return true
}
