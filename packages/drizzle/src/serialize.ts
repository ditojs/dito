import {
  formatPlainDate,
  getEntriesAtDataPath,
  isArray,
  isPlainObject,
  isString,
  parseDataPath
} from '@ditojs/utils'
import type { Application, AssetFile, Storage } from '@ditojs/app'
import { sharedState } from './shared.ts'
import type { AnyModel, Model, Row } from './types.ts'

// What serializing a model has to do, built once per model. Relations are
// only listed if their model, or one reachable through it, has anything to do.
interface Plan {
  hidden: readonly string[]
  dates: readonly string[]
  assets: { path: string[]; storage: string }[]
  relations: [name: string, model: Model][]
  hasWork: boolean
}

const plans = sharedState('serialize/plans', () => new WeakMap<Model, Plan>())
const records = sharedState(
  'serialize/records',
  () => new WeakMap<Row, Model>()
)
const ignoreMissing = () => undefined

// Marks the rows that the loader produces, so `serializeResult()` formats only
// records and leaves other objects untouched.
export function markRecords(model: Model, rows: Row[]) {
  for (const row of rows) {
    records.set(row, model)
  }
}

// Whether the value is a row that the loader produced for the model:
export function isRecord(model: Model, value: unknown): value is Row {
  return getRecordModel(value) === model
}

// The model of a row that the loader produced, which other objects don't have:
export function getRecordModel(value: unknown) {
  return isPlainObject(value) ? records.get(value) : undefined
}

function getPlan(model: Model): Plan {
  let plan = plans.get(model)
  if (!plan) {
    plan = {
      hidden: model.hidden,
      dates: model.dates,
      assets: Object.entries(model.assets).map(([dataPath, { storage }]) => ({
        path: parseDataPath(dataPath),
        storage
      })),
      relations: Object.entries(model.relations)
        .map(([name, relation]): [string, Model] => [name, relation.model])
        .filter(([, related]) => hasWorkReachable(related)),
      hasWork: false
    }
    plan.hasWork = (
      plan.hidden.length > 0 ||
      plan.dates.length > 0 ||
      plan.assets.length > 0 ||
      plan.relations.length > 0
    )
    plans.set(model, plan)
  }
  return plan
}

// Whether the model, or any model reachable through its relations, hides
// properties, formats dates or has assets. Models can refer to each other in
// cycles, so this walks the graph with a visited set.
function hasWorkReachable(
  model: Model,
  visited = new Set<Model>()
): boolean {
  if (visited.has(model)) return false
  visited.add(model)
  return (
    model.hidden.length > 0 ||
    model.dates.length > 0 ||
    Object.keys(model.assets).length > 0 ||
    Object.values(model.relations).some(relation =>
      hasWorkReachable(relation.model, visited)
    )
  )
}

// Formats plain Drizzle rows for HTTP JSON responses, as Dito's
// `Model#$formatJson()` does for Objection models:
// 1. Strips `model.hidden` properties recursively across loaded relations
// 2. Formats `model.dates` Date objects as plain `YYYY-MM-DD`
// 3. Gives asset files at `model.assets` data paths the `url` of their storage
//    (which Objection does when loading them) and signs them, so that clients
//    can send them back
//
// The rows are formatted in place, and returned: they are the objects that the
// loader just created, nobody else holds them. Rows of models with nothing to
// do are returned as they are.
export function serializeRow(
  app: Application,
  model: AnyModel,
  row: Row
): Row {
  return formatRow(app, model, row, new WeakSet())
}

// Parents that refer to the same record share its row, which is formatted
// once: `formatted` holds the rows that are done.
function formatRow(
  app: Application,
  model: Model,
  row: Row,
  formatted: WeakSet<Row>
): Row {
  const plan = getPlan(model)
  if (!plan.hasWork || formatted.has(row)) return row
  formatted.add(row)

  for (const key of plan.hidden) {
    delete row[key]
  }

  for (const key of plan.dates) {
    const val = row[key]
    if (val instanceof Date) {
      // Drizzle reads the columns of dates as midnight in UTC, Postgres'
      // drivers the timestamps marked as dates in local time:
      row[key] =
        model.columns[key]?.columnType === 'PgDate'
          ? val.toISOString().slice(0, 10)
          : formatPlainDate(val)
    }
  }

  const filePaths = new Set<string>()
  for (const { path, storage: storageName } of plan.assets) {
    // Most rows have no value at the first key of the path:
    if (row[path[0]] == null && !path[0].includes('*')) continue
    const storage = app.getStorage(storageName)
    if (!storage) continue
    const entries = getEntriesAtDataPath(row, path, ignoreMissing)
    for (const [entryPath, value] of Object.entries(entries)) {
      const files = isArray(value) ? value : [value]
      for (const [index, file] of files.entries()) {
        const filePath = isArray(value) ? `${entryPath}/${index}` : entryPath
        if (isAssetFile(file) && !filePaths.has(filePath)) {
          filePaths.add(filePath)
          formatFile(storage, file)
        }
      }
    }
  }

  for (const [name, related] of plan.relations) {
    const value = row[name]
    if (isArray(value)) {
      for (const item of value) {
        if (isPlainObject(item)) {
          formatRow(app, related, item, formatted)
        }
      }
    } else if (isPlainObject(value)) {
      formatRow(app, related, value, formatted)
    }
  }

  return row
}

export function serializeResult<T>(app: Application, result: T): T {
  if (isPlainObject(result) || isArray(result)) {
    serializeValue(app, result, new WeakSet(), new WeakSet())
  }
  return result
}

function serializeValue(
  app: Application,
  value: unknown,
  visited: WeakSet<object>,
  formatted: WeakSet<Row>
) {
  if (isArray(value)) {
    if (visited.has(value)) return
    visited.add(value)
    for (const item of value) {
      serializeValue(app, item, visited, formatted)
    }
  } else if (isPlainObject(value)) {
    if (visited.has(value)) return
    visited.add(value)
    const model = records.get(value)
    if (model) {
      formatRow(app, model, value, formatted)
    }
    for (const item of Object.values(value)) {
      serializeValue(app, item, visited, formatted)
    }
  }
}

// Mirrors `Storage#convertAssetFile()` for trusted files, which Objection
// runs when it loads them, and `Model#_signAssetFiles()` when it formats them.
function formatFile(storage: Storage, file: AssetFile) {
  delete file.signature
  const url = storage.getFileUrl(file)
  if (url) {
    file.url = url
  } else {
    delete file.url
  }
  storage.signAssetFile(file)
}

// Only objects with a key are files, not the empty ones of forms:
function isAssetFile(value: unknown): value is AssetFile {
  return isPlainObject(value) && isString(value.key)
}
