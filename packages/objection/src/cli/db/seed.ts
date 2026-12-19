import path from 'path'
import fs from 'fs/promises'
import pico from 'picocolors'
import util from 'util'
import pluralize from 'pluralize'
import { isFunction, isArray, camelize } from '@ditojs/utils'
import type { ObjectionAdapter } from '../../ObjectionAdapter.ts'
import type { ModelClass } from '../../models/Model.ts'
import type { OrArrayOf, PlainObject } from '../../types.ts'

// Seeds are the data of models, or functions that seed them:
type Seed =
  OrArrayOf<PlainObject> | ((models: ObjectionAdapter['models']) => unknown)

export async function seed(adapter: ObjectionAdapter) {
  await adapter.app.setup()
  const seedDir = path.join(adapter.app.basePath, 'seeds')
  const files = await fs.readdir(seedDir)
  const seeds: {
    base: string
    seed: Seed
    modelClass: ModelClass | undefined
    index: number
  }[] = []
  // Create a lookup table with sort indices per model name.
  const modelIndices = Object.keys(adapter.models).reduce(
    (indices: Record<string, number>, name, index) => {
      indices[name] = index
      return indices
    },
    {}
  )
  // Collect all seed, and separate between seed functions and model see data:
  for (const file of files) {
    const { name, ext, base } = path.parse(file)
    if (!name.startsWith('.') && ['.js', '.json'].includes(ext)) {
      const seed = await loadSeed(path.resolve(seedDir, file), ext)
      // Try to determine the related model from the seed name, and use it also
      // to determine seed sequence based on its index in `app.models`.
      const modelClass = (
        adapter.models[name] ||
        adapter.models[camelize(pluralize.singular(name), true)]
      )
      const index = modelClass ? modelIndices[modelClass.name] : Infinity
      seeds.push({
        base,
        seed,
        modelClass,
        index
      })
    }
  }
  // Now sort the seed model data according to `app.models` sorting,
  // as determined by `Application.sortModels()`:
  seeds.sort((entry1, entry2) => entry1.index - entry2.index)
  let isSuccessful = true
  for (const { base, seed, modelClass } of seeds) {
    if (!(await handleSeed(adapter, base, seed, modelClass))) {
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
  const object = await import(file)
  return object.default || object
}

async function handleSeed(
  adapter: ObjectionAdapter,
  base: string,
  seed: Seed,
  modelClass: ModelClass | undefined
) {
  try {
    let res
    if (isFunction(seed)) {
      res = await seed(adapter.models)
    } else if (modelClass) {
      await modelClass.truncate({ cascade: true })
      // Seeds give full graphs, so insert their related models with ids too,
      // instead of relating them:
      res = await modelClass.insertGraph(seed, seedGraphOptions)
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

const seedGraphOptions = { relations: { '*': { added: 'insert' } } } as const
