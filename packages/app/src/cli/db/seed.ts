import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import util from 'node:util'
import pico from 'picocolors'
import pluralize from 'pluralize'
import { camelize, isArray, isFunction } from '@ditojs/utils'
import type { Application } from '../../app/Application.ts'
import type { AppAdapter } from '../../adapters.ts'
import { extractAdapterArg, selectAdapters } from '../utils.ts'

// Seeds are the data of models, or functions that seed them:
type Seed =
  | unknown
  | ((models: AppAdapter['models'], adapter: AppAdapter) => unknown)

interface SeedEntry {
  base: string
  seed: Seed
  adapter: AppAdapter | undefined
  modelName: string | undefined
  index: number
}

export async function seed(app: Application, ...args: string[]) {
  const { adapterName } = extractAdapterArg(args)
  const allAdapters = Object.entries<AppAdapter>(app.adapters)
  const adapters = selectAdapters(app, adapterName)
  const selectedSet = new Set(adapters.map(([, adapter]) => adapter))
  await app.setup()
  const seedDir = path.join(app.basePath, 'seeds')
  const files = await fs.readdir(seedDir)

  // Assign a monotonically increasing sort index to each (adapter, model):
  const modelIndices = new Map<AppAdapter, Record<string, number>>()
  let order = 0
  for (const [, adapter] of adapters) {
    const indices: Record<string, number> = {}
    for (const name of Object.keys(adapter.models)) {
      indices[name] = order++
    }
    modelIndices.set(adapter, indices)
  }

  const seeds: SeedEntry[] = []
  for (const file of files) {
    const { name, ext, base } = path.parse(file)
    if (
      !name.startsWith('.') &&
      !base.endsWith('.d.ts') &&
      ['.js', '.ts', '.json'].includes(ext)
    ) {
      const singular = camelize(pluralize.singular(name), true)
      // Match against all registered adapters first so `--adapter=<name>` does
      // not route another adapter's model-named function seed into the selected
      // adapter as an unmatched seed:
      const allMatches: {
        name: string
        adapter: AppAdapter
        modelName: string
      }[] = []
      for (const [adapterKey, adapter] of allAdapters) {
        if (Object.hasOwn(adapter.models, name)) {
          allMatches.push({ name: adapterKey, adapter, modelName: name })
        } else if (Object.hasOwn(adapter.models, singular)) {
          allMatches.push({ name: adapterKey, adapter, modelName: singular })
        }
      }
      const matches = allMatches.filter(m => selectedSet.has(m.adapter))
      // Skip seeds that belong exclusively to a non-selected adapter:
      if (allMatches.length > 0 && matches.length === 0) {
        continue
      }
      const data = await loadSeed(path.resolve(seedDir, file), ext)
      if (matches.length > 1) {
        throw new Error(
          `Seed '${base}' matches model '${matches[0].modelName}' in ` +
          `multiple adapters (${matches.map(m => m.name).join(', ')}): ` +
          'pass --adapter=<name>.'
        )
      }
      const match = matches[0]
      if (isFunction(data) && !match && adapters.length > 1) {
        throw new Error(
          `Seed '${base}' does not match a model in any adapter: ` +
          'pass --adapter=<name>.'
        )
      }
      const index = match
        ? modelIndices.get(match.adapter)![match.modelName]
        : Infinity
      seeds.push({
        base,
        seed: data,
        adapter: (
          match?.adapter ?? (isFunction(data) ? adapters[0][1] : undefined)
        ),
        modelName: match?.modelName,
        index
      })
    }
  }

  seeds.sort((entry1, entry2) => entry1.index - entry2.index)
  let isSuccessful = true
  for (const entry of seeds) {
    if (!(await handleSeed(entry))) {
      isSuccessful = false
    }
  }
  return isSuccessful
}

async function loadSeed(file: string, ext: string): Promise<Seed> {
  // Read JSON seeds directly, as importing them in Node.js requires the
  // `with { type: 'json' }` import attribute.
  if (ext === '.json') {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  }
  const specifier =
    process.platform === 'win32' || /[?#]/.test(file)
      ? pathToFileURL(file).href
      : file
  const object = await import(specifier)
  return object.default || object
}

async function handleSeed({ base, seed: data, adapter, modelName }: SeedEntry) {
  try {
    let res: unknown
    if (adapter) {
      if (isFunction(data)) {
        res = await data(adapter.models, adapter)
      } else if (modelName && adapter.seedModel) {
        res = await adapter.seedModel(modelName, data)
      }
    }
    if (isArray(res)) {
      console.info(
        pico.green(`${base}:`),
        pico.cyan(`${res.length} seed records created.`)
      )
    } else {
      console.info(
        pico.red(`${base}:`),
        pico.cyan('No seed records created.')
      )
    }
    return true
  } catch (err) {
    console.error(
      pico.red(`${base}:`),
      util.inspect(err, {
        colors: true,
        depth: null,
        maxArrayLength: null
      })
    )
    return false
  }
}
