import {
  and,
  eq,
  getColumns,
  gte,
  inArray,
  isNull,
  lt,
  type Column
} from 'drizzle-orm'
import { tryGetContext } from 'hono/context-storage'
import {
  equals,
  groupBy,
  isArray,
  isDate,
  isEmpty,
  isPlainObject
} from '@ditojs/utils'
import type { AssetFile, Storage } from '@ditojs/app'
import { checkNewAssetFiles, getAssetFiles } from '@ditojs/app/internal'
import type { Session } from '@ditojs/auth'
import { hashPassword } from '@ditojs/auth/internal'
import type { DrizzleAdapter } from './adapter.ts'
import { formatDatabaseRow, setAssetUrls } from './assets.ts'
import { convertRow } from './dialects/index.ts'
import {
  createControlPropError,
  removedProp
} from '@ditojs/server/internal'
import {
  planGraph,
  type GraphPlan,
  type PlanContext,
  type PlannedLinkChange
} from './graphPlan.ts'
import { scheduleGraphWrites } from './graphSchedule.ts'
import { createNotFoundError } from './model.ts'
import { buildWhere } from './shapes.ts'
import { deleteCredentials, getUserSettings } from './users.ts'
import { getChanges, validateGraphData } from './validation.ts'
import {
  createVersionConflictError,
  getChangedVersion,
  getInitialVersion,
  type Version
} from './version.ts'
import type { DrizzleDb, Model, Row } from './types.ts'

interface SaveContext extends PlanContext {
  adapter: DrizzleAdapter
  // Expected root version from `Dito-Record-Version` header, for atomic CAS:
  checkedVersion?: Version
  // Asset files added and keys removed across the entire graph save:
  addedAssetFiles: AssetFile[]
  removedAssetKeys: string[]
  // Foreign assets written to storage during this save, removed on failure:
  importedFiles: { storage: Storage; file: AssetFile }[]
  // The ids of the deleted rows of each model, for their credentials:
  deletedIds: Map<Model, unknown[]>
  // Password updates to refresh the active session fingerprint after commit:
  passwordChanges: {
    model: Model
    id: string | number
    hashProperty: string
    hash: string
  }[]
}

// Loads the stored graph (root + owned to-many + owned to-one + link rows) for
// diffing.
export async function loadStoredGraph(
  tx: DrizzleDb,
  model: Model,
  id: any
): Promise<Row | undefined> {
  const row = await loadStoredRow(tx, model, id)
  if (!row) return undefined
  const visited = new Map<Model, Set<unknown>>()
  await loadStoredRelations(tx, model, row, visited)
  return row
}

async function loadStoredRow(
  tx: DrizzleDb,
  model: Model,
  id: any
): Promise<Row | undefined> {
  const column = model.getColumn(model.idColumn)
  const [row] = await tx
    .select()
    .from(model.table)
    .where(eq(column, model.dialect.convertOperand(column, id)))
  if (row) {
    setAssetUrls(model, [row])
  }
  return row
}

async function loadStoredRelations(
  tx: DrizzleDb,
  model: Model,
  row: Row,
  visited: Map<Model, Set<unknown>>
): Promise<void> {
  const id = row[model.idColumn]
  let seen = visited.get(model)
  if (seen?.has(id)) return
  if (!seen) {
    seen = new Set()
    visited.set(model, seen)
  }
  seen.add(id)

  for (const [name, relation] of Object.entries(model.relations)) {
    const { model: child, from, to, through } = relation
    const relationWhere = buildWhere(child, relation.where)
    if (through) {
      const linkColumns = getColumns(through.table) as Record<string, Column>
      row[name] = relationWhere
        ? await tx
            .select(linkColumns)
            .from(through.table)
            .innerJoin(
              child.table,
              eq(linkColumns[through.to], child.getColumn(to))
            )
            .where(and(eq(linkColumns[through.from], row[from]), relationWhere))
        : await tx
            .select()
            .from(through.table)
            .where(eq(linkColumns[through.from], row[from]))
    } else if (relation.owned && relation.many) {
      const children: Row[] = await tx
        .select()
        .from(child.table)
        .where(and(eq(child.getColumn(to), row[from]), relationWhere))
      setAssetUrls(child, children)
      for (const childRow of children) {
        await loadStoredRelations(tx, child, childRow, visited)
      }
      row[name] = children
    } else if (relation.owned) {
      let found: Row | undefined
      if (row[from] != null) {
        ;[found] = await tx
          .select()
          .from(child.table)
          .where(and(eq(child.getColumn(to), row[from]), relationWhere))
      }
      if (found) {
        setAssetUrls(child, [found])
        await loadStoredRelations(tx, child, found, visited)
      }
      row[name] = found ?? null
    }
  }
}

export function stripWritableData(
  adapter: DrizzleAdapter,
  model: Model,
  data: Row,
  { isPatch = false, graph = false, isRoot = true } = {}
): Row {
  const out: Row = {}
  const hidden = new Set(model.hidden)
  const hashProperty = getUserSettings(adapter, model)?.hash
  for (const [key, value] of Object.entries(data)) {
    if (key === '__proto__') continue
    if (hidden.has(key)) continue
    // Only the server writes the hashes of users:
    if (key === hashProperty) continue
    // Forms send computed properties back, which nobody writes:
    if (Object.hasOwn(model.sqlProperties, key)) continue
    if (Object.hasOwn(model.getProperties, key)) continue
    if (key === model.versionProperty) continue
    if (isRoot && isPatch && key === model.idColumn) continue
    // The saves set the timestamps:
    if (model.timestamps && (key === 'createdAt' || key === 'updatedAt')) {
      continue
    }

    const relation = Object.hasOwn(model.relations, key)
      ? model.relations[key]
      : undefined
    if (relation) {
      if (!graph) continue
      // Don't let relation references write a hidden, hash, or version FK:
      if (
        relation.hasForeignKey && (
          hidden.has(relation.from) ||
          relation.from === hashProperty ||
          relation.from === model.versionProperty
        )
      ) {
        continue
      }
      const child = relation.model
      if (relation.many && !relation.through && isArray(value)) {
        out[key] = value.map(item =>
          isPlainObject(item)
            ? stripWritableData(adapter, child, item, {
                isPatch: item[child.idColumn] != null,
                graph,
                isRoot: false
              })
            : item
        )
      } else if (relation.owned && !relation.many && isPlainObject(value)) {
        out[key] = stripWritableData(adapter, child, value, {
          isPatch: value[child.idColumn] != null,
          graph,
          isRoot: false
        })
      } else {
        out[key] = value
      }
    } else {
      out[key] = value
    }
  }
  return out
}

export async function insertRecord(
  adapter: DrizzleAdapter,
  database: DrizzleDb,
  model: Model,
  rawBody: Row,
  {
    graph = false,
    fromClient = true,
    insertRelated = false,
    forcedValues
  }: {
    graph?: boolean
    fromClient?: boolean
    insertRelated?: boolean
    forcedValues?: Row
  } = {}
): Promise<any> {
  return model.dialect.write(database, async tx => {
    const input = fromClient
      ? stripWritableData(adapter, model, rawBody, { isPatch: false, graph })
      : { ...rawBody }
    if (forcedValues) Object.assign(input, forcedValues)
    checkRemoved(model, input, false)
    const validated = await validateGraphData(adapter, tx, model, input, {
      patch: false,
      graph,
      insertRelated,
      trustedAssets: !fromClient
    })

    const ctx: SaveContext = {
      adapter,
      tx,
      graph,
      delta: false,
      fromClient,
      insertRelated,
      addedAssetFiles: [],
      removedAssetKeys: [],
      importedFiles: [],
      deletedIds: new Map(),
      passwordChanges: []
    }

    return runSave(ctx, async () => {
      const row = await saveGraph(
        ctx,
        model,
        undefined,
        validated,
        forcedValues
      )
      await flushAssetCounts(ctx)
      await flushDeletedCredentials(ctx)
      return row[model.idColumn]
    })
  })
}

export async function patchRecord(
  adapter: DrizzleAdapter,
  database: DrizzleDb,
  model: Model,
  id: any,
  rawBody: Row,
  {
    graph = false,
    delta = false,
    fromClient = true,
    forcedValues,
    nextVersion,
    checkedVersion
  }: {
    graph?: boolean
    delta?: boolean
    fromClient?: boolean
    forcedValues?: Row
    nextVersion?: Row
    checkedVersion?: Version
  } = {}
): Promise<any> {
  return model.dialect.write(database, async tx => {
    const input = fromClient
      ? stripWritableData(adapter, model, rawBody, { isPatch: true, graph })
      : { ...rawBody }
    // Empty deltas change nothing, so keep the version:
    if (!delta || !isEmpty(input)) {
      const hasRelations = (
        graph &&
        Object.keys(model.relations).some(name => name in input)
      )
      const stored = hasRelations
        ? await loadStoredGraph(tx, model, id)
        : await loadStoredRow(tx, model, id)
      if (!stored) throw createNotFoundError(model, id)

      checkRemoved(model, input, delta)
      const validated = await validateGraphData(adapter, tx, model, input, {
        patch: true,
        graph,
        trustedAssets: !fromClient,
        ...(graph && { stored })
      })
      if (nextVersion) Object.assign(validated, nextVersion)

      const ctx: SaveContext = {
        adapter,
        tx,
        graph,
        delta,
        fromClient,
        insertRelated: false,
        checkedVersion,
        addedAssetFiles: [],
        removedAssetKeys: [],
        importedFiles: [],
        deletedIds: new Map(),
        passwordChanges: []
      }

      await runSave(ctx, async () => {
        await saveGraph(ctx, model, stored, validated, forcedValues)
        await flushAssetCounts(ctx)
        await flushDeletedCredentials(ctx)
        flushPasswordChanges(ctx)
      })
    }
    return id
  })
}

export async function deleteRecord(
  adapter: DrizzleAdapter,
  database: DrizzleDb,
  model: Model,
  id: any
): Promise<number> {
  return model.dialect.write(database, async tx => {
    const stored = await loadStoredGraph(tx, model, id)
    if (!stored) throw createNotFoundError(model, id)

    const ctx: SaveContext = {
      adapter,
      tx,
      graph: true,
      delta: false,
      fromClient: true,
      insertRelated: false,
      addedAssetFiles: [],
      removedAssetKeys: [],
      importedFiles: [],
      deletedIds: new Map(),
      passwordChanges: []
    }
    await deleteRow(ctx, model, stored)
    await flushAssetCounts(ctx)
    await flushDeletedCredentials(ctx)
    return 1
  })
}

// Plan all graph writes, schedule them in dependency order (rejecting unknown
// `#ref`s and unbreakable cycles before touching the database), then execute
// removals, scheduled write levels, deferred cycle-breaking keys, post-update
// deletions, and join-table links.
async function saveGraph(
  ctx: SaveContext,
  model: Model,
  stored: Row | undefined,
  body: Row,
  forcedValues?: Row
): Promise<Row> {
  const plan = await planGraph(ctx, model, stored, body, forcedValues)
  const { levels, deferred } = scheduleGraphWrites(plan.nodes)

  // Clear nullable FKs on updated rows that still point at rows scheduled for
  // deletion, so deleting those rows first does not fail with FK violation:
  await releaseReferencesToDeletedRows(ctx, plan)

  // 1. Delete removed child-FK rows and unrelate non-owned rows first, freeing
  //    unique constraints before inserts and updates:
  for (const {
    model: deletedModel,
    stored: deletedStored
  } of plan.deletedRows) {
    await deleteRow(ctx, deletedModel, deletedStored)
  }
  for (const {
    model: unrelatedModel,
    stored: unrelatedStored,
    foreignKey
  } of plan.unrelatedRows) {
    await writeUpdate(ctx, unrelatedModel, unrelatedStored, {
      [foreignKey]: null
    })
  }

  // 2. Write each dependency level in order:
  for (const level of levels) {
    for (const node of level) {
      const deferredBindings = new Set(deferred.get(node) ?? [])
      const values: Row = { ...node.staticValues }
      for (const binding of node.bindings) {
        if (!deferredBindings.has(binding)) {
          const sourceRow = binding.target.row ?? binding.target.stored!
          values[binding.from] = sourceRow[binding.to]
        }
      }
      node.row = node.stored
        ? await writeUpdate(
            ctx,
            node.model,
            node.stored,
            values,
            node.body,
            node === plan.rootNode
          )
        : await writeInsert(ctx, node.model, values, node.body)
    }
  }

  // 3. Patch keys that were deferred to break nullable `#ref` cycles through
  //    `writeUpdate()`, so hooks, timestamps, and versions run as in Objection:
  for (const [node, bindings] of deferred) {
    const patch: Row = {}
    for (const binding of bindings) {
      const sourceRow = binding.target.row ?? binding.target.stored!
      patch[binding.from] = sourceRow[binding.to]
    }
    node.row = await writeUpdate(ctx, node.model, node.row!, patch)
  }

  // 4. Delete replaced/nulled parent-FK owned-one children now that parent FKs
  //    no longer point to them:
  for (const {
    model: orphanModel,
    stored: orphanStored
  } of plan.orphanParentFkOwnedOnes) {
    await deleteRow(ctx, orphanModel, orphanStored)
  }

  // 5. Apply many-to-many (`through`) link changes now that all rows exist:
  for (const change of plan.linkChanges) {
    await applyLinkChange(ctx, change)
  }

  return plan.rootNode.row!
}

async function releaseReferencesToDeletedRows(
  ctx: SaveContext,
  plan: GraphPlan
) {
  if (plan.deletedRows.length === 0) return
  for (const node of plan.nodes) {
    if (!node.stored) continue
    const clearPatch: Row = {}
    for (const relation of Object.values(node.model.relations)) {
      if (!relation.hasForeignKey) continue
      if (node.model.getColumn(relation.from).notNull) continue
      const currentFk = node.stored[relation.from]
      if (currentFk == null) continue
      const isDeletingTarget = plan.deletedRows.some(
        deleted => (
          deleted.model === relation.model &&
          deleted.stored[relation.to] === currentFk
        )
      )
      if (!isDeletingTarget) continue
      const isChangingFk = (
        (
          relation.from in node.staticValues &&
          !equals(node.staticValues[relation.from], currentFk)
        ) ||
        node.bindings.some(binding => binding.from === relation.from)
      )
      if (isChangingFk) {
        clearPatch[relation.from] = null
      }
    }
    if (!isEmpty(clearPatch)) {
      await ctx.tx
        .update(node.model.table)
        .set(clearPatch)
        .where(
          eq(
            node.model.getColumn(node.model.idColumn),
            node.stored[node.model.idColumn]
          )
        )
    }
  }
}

async function writeInsert(
  ctx: SaveContext,
  model: Model,
  values: Row,
  input: Row = values
): Promise<Row> {
  const { tx, adapter } = ctx
  await applyPassword(adapter, model, values, input)
  if (model.timestamps) {
    const now = new Date()
    values.createdAt ??= now
    values.updatedAt ??= now
  }
  // Versions start with the record, unless the database has a default:
  const { versionProperty } = model
  if (versionProperty && !model.getColumn(versionProperty).hasDefault) {
    values[versionProperty] ??= getInitialVersion(model)
  }
  await model.hooks['before:insert']?.({
    items: [values],
    inputs: [input],
    tx,
    get app() {
      return adapter.app
    }
  })
  await importForeignAssets(ctx, model, undefined, values)
  collectRowAssetDiff(ctx, model, undefined, values)
  const row = await model.dialect.insert(
    tx,
    model,
    convertRow(model.dialect, model.table, formatDatabaseRow(model, values))
  )
  setAssetUrls(model, [row])
  await model.hooks['after:insert']?.({
    items: [row],
    inputs: [input],
    tx,
    get app() {
      return adapter.app
    }
  })
  return row
}

async function writeUpdate(
  ctx: SaveContext,
  model: Model,
  stored: Row,
  values: Row,
  input: Row = values,
  checkRootVersion = false
): Promise<Row> {
  const { tx, adapter } = ctx
  await applyPassword(adapter, model, values, input)
  // Graphs only save the rows whose values change, as Objection's `OnlyNeeded`:
  if (ctx.graph && isEmpty(getChanges(model, stored, values))) {
    return stored
  }
  const id = stored[model.idColumn]
  if (model.timestamps) {
    delete values.createdAt
  }
  const hookItem = { ...values, [model.idColumn]: id }
  await model.hooks['before:update']?.({
    items: [hookItem],
    inputs: [input],
    stored: [stored],
    tx,
    get app() {
      return adapter.app
    }
  })
  const { [model.idColumn]: _id, ...afterHook } = hookItem
  await importForeignAssets(ctx, model, stored, afterHook)
  const changes = getChanges(model, stored, afterHook)
  let row: Row
  if (Object.keys(changes).length > 0) {
    collectRowAssetDiff(ctx, model, stored, changes)
    const hashProperty = getUserSettings(adapter, model)?.hash
    if (
      hashProperty &&
      hashProperty in changes &&
      typeof changes[hashProperty] === 'string'
    ) {
      ctx.passwordChanges.push({
        model,
        id: id as string | number,
        hashProperty,
        hash: changes[hashProperty]
      })
    }
    if (model.timestamps) {
      changes.updatedAt = new Date()
    }
    const { versionProperty } = model
    if (versionProperty && !(versionProperty in changes)) {
      changes[versionProperty] = getChangedVersion(
        model,
        stored[versionProperty]
      )
    }
    const versionCondition =
      checkRootVersion && versionProperty && ctx.checkedVersion !== undefined
        ? buildVersionCondition(
            model.getColumn(versionProperty),
            ctx.checkedVersion
          )
        : undefined
    const updated = await model.dialect.update(
      tx,
      model,
      id,
      convertRow(model.dialect, model.table, formatDatabaseRow(model, changes)),
      versionCondition
    )
    if (!updated) {
      if (versionCondition) throw createVersionConflictError()
      throw createNotFoundError(model, id)
    }
    setAssetUrls(model, [updated])
    row = { ...stored, ...updated }
  } else {
    row = stored
  }
  await model.hooks['after:update']?.({
    items: [row],
    inputs: [input],
    stored: [stored],
    tx,
    get app() {
      return adapter.app
    }
  })
  return row
}

async function applyLinkChange(ctx: SaveContext, change: PlannedLinkChange) {
  const { tx } = ctx
  const { parentNode, relation, stored, deltaRemovedKeys, items } = change
  const { table, from, to, extras } = relation.through!
  const { dialect } = relation.model
  const columns = getColumns(table) as Record<string, Column>
  const parentKey = (parentNode.row ?? parentNode.stored!)[relation.from]
  const storedByTarget = new Map(stored.map(link => [link[to], link]))

  // Resolve `#ref` / newly inserted targets and deduplicate by target key
  // before computing removals:
  const resolvedItems = new Map<unknown, Row>()
  for (const item of items) {
    const targetKey = item.targetNode
      ? (item.targetNode.row ?? item.targetNode.stored!)[relation.to]
      : item.targetKey
    resolvedItems.set(targetKey, item.extras)
  }

  const removedKeys =
    ctx.delta && relation.many
      ? deltaRemovedKeys
      : stored
          .filter(link => !resolvedItems.has(link[to]))
          .map(link => link[to])

  if (removedKeys.length > 0) {
    await tx
      .delete(table)
      .where(
        and(eq(columns[from], parentKey), inArray(columns[to], removedKeys))
      )
    for (const key of removedKeys) {
      storedByTarget.delete(key)
    }
  }

  const toInsert: Row[] = []
  for (const [targetKey, itemExtras] of resolvedItems) {
    const existing = storedByTarget.get(targetKey)
    if (!existing) {
      toInsert.push({ [from]: parentKey, [to]: targetKey, ...itemExtras })
    } else if (
      extras.some(
        key => key in itemExtras && !equals(itemExtras[key], existing[key])
      )
    ) {
      await tx
        .update(table)
        .set(convertRow(dialect, table, itemExtras))
        .where(and(eq(columns[from], parentKey), eq(columns[to], targetKey)))
    }
  }
  if (toInsert.length > 0) {
    await tx
      .insert(table)
      .values(toInsert.map(row => convertRow(dialect, table, row)))
  }
}

async function deleteRow(ctx: SaveContext, model: Model, stored: Row) {
  const { tx, adapter } = ctx
  const id = stored[model.idColumn]

  await model.hooks['before:delete']?.({
    items: [stored],
    tx,
    get app() {
      return adapter.app
    }
  })

  // Record assets removed by this deletion.
  for (const { file } of getAssetFiles(stored, Object.keys(model.assets))) {
    ctx.removedAssetKeys.push(file.key)
  }

  // 1. Delete child-FK owned rows & links BEFORE parent row.
  const parentFkOwnedOnes: { childModel: Model; storedChild: Row }[] = []
  for (const [name, relation] of Object.entries(model.relations)) {
    const childModel = relation.model
    if (relation.through) {
      const { table, from } = relation.through
      const columns = getColumns(table) as Record<string, Column>
      await tx.delete(table).where(eq(columns[from], stored[relation.from]))
    } else if (relation.owned && relation.many) {
      for (const childRow of stored[name] ?? []) {
        await deleteRow(ctx, childModel, childRow)
      }
    } else if (relation.owned && stored[name]) {
      if (relation.hasForeignKey) {
        parentFkOwnedOnes.push({ childModel, storedChild: stored[name] })
      } else {
        await deleteRow(ctx, childModel, stored[name])
      }
    }
  }

  // 2. Delete parent row itself.
  await tx
    .delete(model.table)
    .where(eq(model.getColumn(model.idColumn), id))
  const deletedIds = ctx.deletedIds.get(model)
  if (deletedIds) {
    deletedIds.push(id)
  } else {
    ctx.deletedIds.set(model, [id])
  }

  // 3. Delete parent-FK owned-one children AFTER parent row releases the FK.
  for (const { childModel, storedChild } of parentFkOwnedOnes) {
    await deleteRow(ctx, childModel, storedChild)
  }

  await model.hooks['after:delete']?.({
    items: [stored],
    tx,
    get app() {
      return adapter.app
    }
  })
}

// Only the lists of deltas hold removed rows, which they mark with `true`:
function checkRemoved(
  model: Model,
  data: Row,
  delta: boolean,
  path: (string | number)[] = []
) {
  if (removedProp in data) {
    throw createControlPropError(removedProp, path)
  }
  for (const [name, relation] of Object.entries(model.relations)) {
    const value = data[name]
    if (isArray(value)) {
      for (const [index, row] of value.entries()) {
        const isRemoved = delta && relation.many && row?.[removedProp] === true
        if (isPlainObject(row) && !isRemoved) {
          checkRemoved(relation.model, row, delta, [...path, name, index])
        }
      }
    } else if (isPlainObject(value)) {
      checkRemoved(relation.model, value, delta, [...path, name])
    }
  }
}

async function runSave<T>(
  ctx: SaveContext,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    // Remove foreign assets already written to storage, since DB rollbacks do
    // not undo storage writes:
    for (const { storage, file } of ctx.importedFiles) {
      try {
        await storage.removeFile(file)
      } catch (removeError) {
        ctx.adapter.app.emit('error', removeError)
      }
    }
    throw error
  }
}

async function importForeignAssets(
  ctx: SaveContext,
  model: Model,
  stored: Row | undefined,
  values: Row
) {
  const { adapter, tx } = ctx
  checkNewAssetFiles(model.assets, values, stored)
  const dataPaths = Object.keys(model.assets)
  if (!adapter.assets || dataPaths.length === 0) return
  const entries = getAssetFiles(values, dataPaths)
  if (entries.length === 0) return
  for (const [dataPath, group] of Object.entries(
    groupBy(entries, 'dataPath')
  )) {
    const config = model.assets[dataPath]
    const storage = adapter.app.getStorage(config.storage)!
    await adapter.addForeignAssets(
      storage,
      group.map(entry => entry.file),
      tx,
      config,
      file => ctx.importedFiles.push({ storage, file })
    )
  }
}

async function flushAssetCounts(ctx: SaveContext) {
  const { assets } = ctx.adapter
  if (!assets) return
  if (ctx.addedAssetFiles.length > 0) {
    await assets.incrementCounts(ctx.tx, ctx.addedAssetFiles)
  }
  if (ctx.removedAssetKeys.length > 0) {
    await assets.decrementCounts(ctx.tx, ctx.removedAssetKeys)
  }
}

// One statement per model, for all of its rows that the save deleted:
async function flushDeletedCredentials(ctx: SaveContext) {
  for (const [model, ids] of ctx.deletedIds) {
    await deleteCredentials(ctx.adapter, ctx.tx, model, ids)
  }
}

async function applyPassword(
  adapter: DrizzleAdapter,
  model: Model,
  values: Row,
  input: Row
): Promise<string | null> {
  const settings = getUserSettings(adapter, model)
  if (settings && typeof input.password === 'string') {
    const hash = await hashPassword(input.password)
    values[settings.hash] = hash
    return hash
  }
  return null
}

// Keep the session of the request after the user changed their password, while
// ending their other sessions (rolled back by `session.commit()` on error):
function flushPasswordChanges(ctx: SaveContext) {
  const session = tryGetContext<{ Variables: { session?: Session } }>()?.var
    .session
  if (session) {
    for (const { model, id, hashProperty, hash } of ctx.passwordChanges) {
      session.refreshFingerprint(model.name, { id, [hashProperty]: hash })
    }
  }
}

function collectRowAssetDiff(
  ctx: SaveContext,
  model: Model,
  stored: Row | undefined,
  incoming: Row
) {
  const dataPaths = Object.keys(model.assets)
  if (dataPaths.length === 0) return

  const remaining = stored
    ? getAssetFiles(stored, dataPaths).map(({ file }) => file.key)
    : []
  const nextFiles = getAssetFiles(
    stored ? { ...stored, ...incoming } : incoming,
    dataPaths
  ).map(({ file }) => file)
  for (const file of nextFiles) {
    const index = remaining.indexOf(file.key)
    if (index >= 0) {
      remaining.splice(index, 1)
    } else {
      ctx.addedAssetFiles.push(file)
    }
  }
  ctx.removedAssetKeys.push(...remaining)
}

// Postgres timestamps have microsecond precision while JS `Date` truncates to
// milliseconds, so compare `mode: 'date'` versions over `[v, v + 1ms)`.
function buildVersionCondition(column: Column, version: Version) {
  if (version === null) return isNull(column)
  if (isDate(version)) {
    return and(
      gte(column, version),
      lt(column, new Date(version.getTime() + 1))
    )
  }
  return eq(column, version)
}
