import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import { convertSchema, getIssueMessage } from '@ditojs/schema'
import {
  clone,
  equals,
  getValueAtDataPath,
  isArray,
  isDate,
  isPlainObject,
  mapValues,
  parseDataPath,
  pickBy
} from '@ditojs/utils'
import { AssetFile, type Storage } from '@ditojs/app'
import {
  getAssetFiles,
  isUnverifiedImport,
  setUnverifiedImport
} from '@ditojs/app/internal'
import { createValidationError } from '@ditojs/server'
import type { DrizzleAdapter } from './adapter.ts'
import { removedProp } from '@ditojs/server/internal'
import type { DrizzleDb, Model, ModelRelation, Row } from './types.ts'
import { createPasswordSchema, getUserSettings } from './users.ts'

type TrustedAssets = boolean | 'all'

interface ValidateOptions {
  patch: boolean
  graph: boolean
  validateGraph?: boolean
  insertRelated?: boolean
  trustedAssets?: TrustedAssets
  stored?: Row
}

interface Issue {
  message: string
  code: string
  path: PropertyKey[]
}

interface Validators {
  columns: z.ZodType
  record: z.ZodType | null
}

// The database of the validation that runs, which the `validate()` functions
// of its cached validators receive:
const databases = new AsyncLocalStorage<DrizzleDb>()

// The validators of the models of each adapter, which their `validate()`
// functions receive, by the kind of validation:
const validatorsByAdapter = new WeakMap<
  DrizzleAdapter,
  WeakMap<Model, Map<string, Validators>>
>()

// Converts the rules of the columns and the `validate()` of the model to Zod.
// Inserts apply `required`, except to the `filledKeys`, which the save fills
// in. Patches only validate the given properties.
export function getValidators(
  adapter: DrizzleAdapter,
  model: Model,
  { patch, validateGraph = false, trustedAssets = false }: ValidateOptions,
  filledKeys: string[] = []
): Validators {
  const minPasswordLength = getUserSettings(adapter, model)?.minPasswordLength
  const kind = [
    patch ? 'patch' : 'insert',
    validateGraph,
    trustedAssets,
    minPasswordLength,
    ...filledKeys
  ].join()
  let validatorsByModel = validatorsByAdapter.get(adapter)
  if (!validatorsByModel) {
    validatorsByModel = new WeakMap()
    validatorsByAdapter.set(adapter, validatorsByModel)
  }
  let kinds = validatorsByModel.get(model)
  if (!kinds) {
    kinds = new Map()
    validatorsByModel.set(model, kinds)
  }
  if (!kinds.has(kind)) {
    const options = {
      patch,
      async: true,
      formats: adapter.formats,
      // The properties of models hold data of other models, by their names:
      types: mapValues(adapter.models, other =>
        createModelType(adapter, other, trustedAssets)
      ),
      context: {
        // `@ditojs/schema` spreads the context per call, reading these:
        get app() {
          return adapter.app
        },
        adapter,
        get database() {
          return databases.getStore()
        },
        options: { patch, async: true, graph: validateGraph }
      }
    }
    kinds.set(kind, {
      columns: convertSchema(
        {
          type: 'object',
          properties: {
            ...mapValues(model.columnSchemas, (schema, key) =>
              filledKeys.includes(key) ? { ...schema, required: false } : schema
            ),
            ...(
              (
                minPasswordLength !== undefined &&
                !('password' in model.columnSchemas)
              )
                ? { password: createPasswordSchema(minPasswordLength) }
                : {}
            )
          }
        },
        options
      ),
      record: model.validate
        ? convertSchema({ validate: model.validate }, options)
        : null
    })
  }
  return kinds.get(kind)!
}

// Data of models in properties holds its relations, as in graphs. Its issues
// are reported at their paths within the property, with their codes:
function createModelType(
  adapter: DrizzleAdapter,
  model: Model,
  trustedAssets: TrustedAssets
) {
  return z.looseObject({}).transform(async (data, payload) => {
    const issues: Issue[] = []
    const validated = await validateNode(
      adapter,
      model,
      data,
      { patch: false, graph: true, validateGraph: true, trustedAssets },
      [],
      issues
    )
    for (const { message, code, path } of issues) {
      payload.addIssue({ code: 'custom', message, path, params: { code } })
    }
    return validated
  })
}

// Validates the data for the `database` that saves it, which is a transaction
// or the database of the adapter:
export async function validateGraphData(
  adapter: DrizzleAdapter,
  database: DrizzleDb,
  model: Model,
  data: Row,
  options: ValidateOptions
): Promise<Row> {
  const issues: Issue[] = []
  const validated = await databases.run(database, () =>
    validateNode(
      adapter,
      model,
      data,
      options,
      [],
      issues,
      undefined,
      options.stored
    )
  )
  if (issues.length > 0) {
    throw createValidationError(issues, {
      type: 'ModelValidation',
      message: `The provided data for the ${model.name} model is not valid`
    })
  }
  return validated
}

async function validateNode(
  adapter: DrizzleAdapter,
  model: Model,
  data: Row,
  options: ValidateOptions,
  path: PropertyKey[],
  issues: Issue[],
  // The key of owned records that refers to their owner:
  ownerKey?: string,
  stored?: Row
): Promise<Row> {
  // Add the issues of a Zod error, at their path within the node. Those of
  // models in properties keep their codes in `params`:
  const addIssues = (error: z.ZodError) => {
    for (const issue of error.issues) {
      issues.push({
        message: issue.message,
        code: (issue.code === 'custom' && issue.params?.code) || issue.code,
        path: [...path, ...issue.path]
      })
    }
  }
  // The issues of other records don't concern the `validate()` of this one:
  const issueCount = issues.length

  // Strip relation keys, read-only computed properties, and graph metadata
  // (`#id`, `#ref`) before column schema validation.
  const relationNames = new Set(Object.keys(model.relations))
  const columnData: Row = {}
  for (const [key, value] of Object.entries(data)) {
    if (
      key !== '__proto__' &&
      !relationNames.has(key) &&
      !Object.hasOwn(model.sqlProperties, key) &&
      !Object.hasOwn(model.getProperties, key) &&
      key !== '#id' &&
      key !== '#ref'
    ) {
      columnData[key] = value
    }
  }

  // In graph patches, compare against the stored row before validation fills
  // defaults: skip unchanged rows, and keep only changed columns on changed
  // rows so defaults never write into untouched columns.
  const changedKeys =
    options.graph && options.patch && stored
      ? new Set(Object.keys(getChanges(model, stored, columnData)))
      : null

  let parsed: Row = {}
  let parsedColumns: Row = {}
  let record: z.ZodType | null = null
  if (!changedKeys || changedKeys.size > 0) {
    const { columnInput, assetFiles } = convertAssetFiles(
      adapter,
      model,
      columnData,
      options.trustedAssets ?? false
    )

    // Inserts don't need the keys that the save fills in: the one of the owner,
    // and in graphs those of the records that the data relates.
    const filledKeys = options.patch
      ? []
      : [
          ...(ownerKey ? [ownerKey] : []),
          ...(options.graph ? Object.values(model.relations) : [])
            .filter(
              ({ name, hasForeignKey }) => (
                hasForeignKey && isPlainObject(data[name])
              )
            )
            .map(relation => relation.from)
        ]
    const validators = getValidators(adapter, model, options, filledKeys)
    record = validators.record
    const result = await validators.columns.safeParseAsync(columnInput, {
      error: getIssueMessage
    })
    const validatedColumns: Row = result.success
      ? { ...(result.data as Row) }
      : { ...columnInput }
    if (!result.success) {
      addIssues(result.error)
    }
    if (assetFiles) {
      // Zod object schemas return plain objects, stripping the `AssetFile`
      // prototype and its hidden `data` buffer; restore the `AssetFile`
      // instance with the parsed fields:
      for (const { path: assetPath, file, storage } of assetFiles) {
        const parsedFile = getValueAtDataPath(validatedColumns, assetPath)
        if (
          parsedFile &&
          typeof parsedFile === 'object' &&
          parsedFile !== file
        ) {
          AssetFile.convert(parsedFile, storage)
          if (isUnverifiedImport(file)) {
            setUnverifiedImport(parsedFile)
          }
          if (file.data) {
            parsedFile.data = file.data
          }
        }
      }
    }
    parsedColumns = { ...validatedColumns }
    parsed = changedKeys
      ? pickBy(
          validatedColumns,
          (_value, key) => changedKeys.has(key) || key === model.idColumn
        )
      : { ...validatedColumns }
  } else if (model.idColumn in columnData) {
    parsed[model.idColumn] = columnData[model.idColumn]
  }
  if ('#id' in data) parsed['#id'] = data['#id']
  if ('#ref' in data) parsed['#ref'] = data['#ref']

  // Validate nested relations when in graph mode.
  if (options.graph) {
    for (const [name, relation] of Object.entries(model.relations)) {
      if (!Object.hasOwn(data, name) || data[name] === undefined) continue
      const val = data[name]
      if (relation.many && !relation.through) {
        if (!Array.isArray(val)) {
          issues.push({
            message: 'must be a list',
            code: 'invalid_type',
            path: [...path, name]
          })
          continue
        }
        const childModel = relation.model
        const storedChildren = isArray(stored?.[name])
          ? new Map(
              (stored[name] as Row[]).map(row => [
                row[childModel.idColumn],
                row
              ])
            )
          : null
        const out: Row[] = []
        for (let i = 0; i < val.length; i++) {
          const item = val[i]
          if (!item || typeof item !== 'object') {
            issues.push({
              message: 'must be an object',
              code: 'invalid_type',
              path: [...path, name, i]
            })
            continue
          }
          // Deltas only name the rows that they remove:
          if (item[removedProp]) {
            out.push(item)
            continue
          }
          const isChildPatch = (
            !options.insertRelated &&
            item[childModel.idColumn] != null
          )
          // Records that aren't owned are related by their id, not changed:
          if (isChildPatch && !relation.owned) {
            const idKey = childModel.idColumn
            const parsedId = await validateReferenceKey(
              adapter,
              childModel,
              idKey,
              item[idKey],
              [...path, name, i],
              issues
            )
            out.push({ [idKey]: parsedId })
            continue
          }
          out.push(
            await validateNode(
              adapter,
              childModel,
              item,
              { ...options, patch: isChildPatch },
              [...path, name, i],
              issues,
              relation.to,
              storedChildren?.get(item[childModel.idColumn])
            )
          )
        }
        parsed[name] = out
      } else if (relation.owned && !relation.many && !relation.through) {
        if (val === null) {
          parsed[name] = null
        } else if (!val || typeof val !== 'object') {
          issues.push({
            message: 'must be an object',
            code: 'invalid_type',
            path: [...path, name]
          })
        } else {
          const childModel = relation.model
          const isChildPatch = (
            !options.insertRelated &&
            val[childModel.idColumn] != null
          )
          const existingChild = stored?.[name]
          const storedChild =
            existingChild?.[childModel.idColumn] === val[childModel.idColumn]
              ? existingChild
              : undefined
          parsed[name] = await validateNode(
            adapter,
            childModel,
            val,
            { ...options, patch: isChildPatch },
            [...path, name],
            issues,
            relation.hasForeignKey ? undefined : relation.to,
            storedChild
          )
        }
      } else if (!relation.owned && relation.hasForeignKey) {
        if (val === null) {
          parsed[name] = null
        } else if (
          isPlainObject(val) &&
          typeof val['#ref'] === 'string'
        ) {
          parsed[name] = val
        } else if (
          options.insertRelated &&
          isPlainObject(val) &&
          !isBareReference(val, relation.to)
        ) {
          parsed[name] = await validateNode(
            adapter,
            relation.model,
            val,
            { ...options, patch: false },
            [...path, name],
            issues
          )
        } else if (typeof val === 'object' && val[relation.to] != null) {
          const parsedKey = await validateReferenceKey(
            adapter,
            relation.model,
            relation.to,
            val[relation.to],
            [...path, name],
            issues
          )
          parsed[name] = { ...val, [relation.to]: parsedKey }
        } else {
          issues.push({
            message: 'must be a reference object',
            code: 'invalid_type',
            path: [...path, name]
          })
        }
      } else if (relation.through) {
        if (relation.many) {
          if (!Array.isArray(val)) {
            issues.push({
              message: 'must be a list',
              code: 'invalid_type',
              path: [...path, name]
            })
          } else {
            const out: Row[] = []
            for (let i = 0; i < val.length; i++) {
              const validatedItem = await validateThroughItem(
                adapter,
                relation,
                val[i],
                options,
                [...path, name, i],
                issues
              )
              if (validatedItem) out.push(validatedItem)
            }
            parsed[name] = out
          }
        } else if (val === null) {
          parsed[name] = null
        } else {
          const validatedItem = await validateThroughItem(
            adapter,
            relation,
            val,
            options,
            [...path, name],
            issues
          )
          if (validatedItem) parsed[name] = validatedItem
        }
      }
    }
  }

  // During saves each node's `validate()` sees only its own columns with
  // `options.graph: false`; whole-graph callers (`validateRecord()` and
  // model-typed JSON properties) pass `parsed` with its relations and
  // `options.graph: true`:
  if (record && issues.length === issueCount) {
    const result = await record.safeParseAsync(
      options.validateGraph ? parsed : parsedColumns,
      { error: getIssueMessage }
    )
    if (!result.success) {
      addIssues(result.error)
    }
  }

  return parsed
}

// Delegate incoming asset file checks, `signature` / untrusted `data`
// stripping, and `AssetFile` conversion to `Storage.convertAssetFile()`:
function convertAssetFiles(
  adapter: DrizzleAdapter,
  model: Model,
  data: Row,
  trusted: TrustedAssets
) {
  const dataPaths = Object.keys(model.assets)
  if (dataPaths.length === 0) {
    return { columnInput: data, assetFiles: null }
  }
  // Hand `AssetFile` instances through `clone()` untouched so their prototype
  // and hidden `data` buffer survive for `Storage.convertAssetFile()`:
  const transferables = getAssetFiles(data, dataPaths)
    .map(entry => entry.file)
    .filter(file => file instanceof AssetFile)
  const converted = clone(data, { transferables })
  const assetFiles: { path: string; file: AssetFile; storage: Storage }[] = []
  for (const { file, path, dataPath } of getAssetFiles(converted, dataPaths)) {
    // The adapter checked on setup that the app has the storage:
    const storage = adapter.app.getStorage(model.assets[dataPath].storage)!
    // Foreign URLs still go through signature/allowForeign checks even for
    // server-side saves, so only trust stored assets without a URL or whose
    // URL belongs to one of the app's storages (including cross-storage copy).
    // `validateRecord()` imports nothing, so `'all'` trusts every stored URL:
    const isTrusted = (
      trusted === 'all' || (
        trusted && (
          !file.url ||
          Object.values(adapter.app.storages).some(
            candidate => file.url === candidate.getFileUrl(file)
          )
        )
      )
    )
    storage.convertAssetFile(file, { trusted: isTrusted })
    assetFiles.push({ path, file, storage })
  }
  return { columnInput: converted, assetFiles }
}

async function validateThroughItem(
  adapter: DrizzleAdapter,
  relation: ModelRelation,
  item: unknown,
  options: ValidateOptions,
  itemPath: PropertyKey[],
  issues: Issue[]
): Promise<Row | null> {
  if (!isPlainObject(item)) {
    issues.push({
      message: 'must be a reference object',
      code: 'invalid_type',
      path: itemPath
    })
    return null
  }
  if (
    (relation.many && item[removedProp]) ||
    typeof item['#ref'] === 'string'
  ) {
    return item
  }
  const { extras } = relation.through!
  if (options.insertRelated) {
    const targetData = Object.fromEntries(
      Object.entries(item).filter(([key]) => !extras.includes(key))
    )
    if (!isBareReference(targetData, relation.to)) {
      const validatedTarget = await validateNode(
        adapter,
        relation.model,
        targetData,
        { ...options, patch: false },
        itemPath,
        issues
      )
      const extraValues = Object.fromEntries(
        extras.filter(key => key in item).map(key => [key, item[key]])
      )
      return { ...validatedTarget, ...extraValues }
    }
  }
  if (item[relation.to] == null) {
    issues.push({
      message: 'must be a reference object',
      code: 'invalid_type',
      path: itemPath
    })
    return null
  }
  const parsedKey = await validateReferenceKey(
    adapter,
    relation.model,
    relation.to,
    item[relation.to],
    itemPath,
    issues
  )
  return { ...item, [relation.to]: parsedKey }
}

async function validateReferenceKey(
  adapter: DrizzleAdapter,
  targetModel: Model,
  key: string,
  value: unknown,
  path: PropertyKey[],
  issues: Issue[]
) {
  const { columns } = getValidators(adapter, targetModel, {
    patch: true,
    graph: false
  })
  const result = await columns.safeParseAsync(
    { [key]: value },
    { error: getIssueMessage }
  )
  if (!result.success) {
    for (const issue of result.error.issues) {
      issues.push({
        message: issue.message,
        code: (issue.code === 'custom' && issue.params?.code) || issue.code,
        path: [...path, ...issue.path]
      })
    }
    return value
  }
  return (result.data as Row)[key]
}

// Objects holding only the referenced key refer to an existing row; objects
// with other properties are inline records to insert under `insertRelated`:
function isBareReference(value: Row, key: string) {
  const keys = Object.keys(value)
  return keys.length === 1 && keys[0] === key && value[key] != null
}

function getColumnAssetPaths(model: Model, key: string): string[] {
  return Object.keys(model.assets).filter(
    dataPath => parseDataPath(dataPath)[0] === key
  )
}

function stripAssetMeta(key: string, value: unknown, dataPaths: string[]) {
  const wrapper = { [key]: clone(value) }
  for (const { file } of getAssetFiles(wrapper, dataPaths)) {
    delete file.url
    delete file.signature
  }
  return wrapper[key]
}

// The values that differ from those of the stored row. Timestamp strings equal
// stored `Date`s (date-only strings stay distinct, as they parse as local
// midnight elsewhere), and asset files equal when everything but `url` and
// `signature` matches:
export function getChanges(model: Model, stored: Row, values: Row): Row {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => {
      if (value === undefined) return false
      const current = stored[key]
      if (equals(value, current)) return false
      if (
        isDate(current) &&
        typeof value === 'string' &&
        value.includes('T') &&
        Date.parse(value) === current.getTime()
      ) {
        return false
      }
      const assetPaths = getColumnAssetPaths(model, key)
      if (assetPaths.length > 0) {
        const hasInlineData = getAssetFiles({ [key]: value }, assetPaths).some(
          ({ file }) => file instanceof AssetFile && file.data != null
        )
        if (
          !hasInlineData &&
          equals(
            stripAssetMeta(key, value, assetPaths),
            stripAssetMeta(key, current, assetPaths)
          )
        ) {
          return false
        }
      }
      return true
    })
  )
}
