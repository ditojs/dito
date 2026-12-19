import { and, eq, getColumns, inArray } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { tryGetContext } from 'hono/context-storage'
import {
  equals,
  groupBy,
  isArray,
  isEmpty,
  isPlainObject
} from '@ditojs/utils'
import type { AssetFile, Storage } from '@ditojs/app'
import type {} from '@ditojs/auth'
import type { DitoEnv } from '@ditojs/server'
import type { DrizzleAdapter } from './adapter.ts'
import { addForeignAssets, getAssetFiles } from './assets.ts'
import { createControlPropError, removedProp } from './delta.ts'
import {
  planGraph,
  type PlanContext,
  type PlannedLinkChange
} from './graphPlan.ts'
import { scheduleGraphWrites } from './graphSchedule.ts'
import { createNotFoundError } from './model.ts'
import { deleteCredentials, getUserColumns, hashPassword } from './users.ts'
import { validateGraphData } from './validation.ts'
import { getChangedVersion, getInitialVersion } from './version.ts'
import type { DrizzleDb, Model, Row } from './types.ts'

interface SaveContext extends PlanContext {
  adapter: DrizzleAdapter
  // Asset files added and keys removed across the entire graph save:
  addedAssetFiles: AssetFile[]
  removedAssetKeys: string[]
  // Foreign assets written to storage during this save, removed on failure:
  importedFiles: { storage: Storage; file: AssetFile }[]
  // The ids of the deleted rows of each model, for their credentials:
  deletedIds: Map<Model, unknown[]>
  // Password updates to refresh the active session fingerprint after commit:
  passwordChanges: { model: Model; id: string | number; hash: string }[]
}

// Loads the stored graph (root + owned to-many + owned to-one + link rows) for
// diffing.
export async function loadStoredGraph(
  tx: DrizzleDb,
  model: Model,
  id: any
): Promise<Row | undefined> {
  const [row] = await tx
    .select()
    .from(model.table)
    .where(eq(model.getColumn(model.idColumn), id))
  if (!row) return undefined
  await loadStoredRelations(tx, model, row)
  return row
}

async function loadStoredRelations(
  tx: DrizzleDb,
  model: Model,
  row: Row
): Promise<void> {
  for (const [name, relation] of Object.entries(model.relations)) {
    const { model: child, from, to, through } = relation
    if (through) {
      const linkColumns = getColumns(through.table) as Record<string, PgColumn>
      row[name] = await tx
        .select()
        .from(through.table)
        .where(eq(linkColumns[through.from], row[from]))
    } else if (relation.owned && relation.many) {
      const children: Row[] = await tx
        .select()
        .from(child.table)
        .where(eq(child.getColumn(to), row[from]))
      for (const childRow of children) {
        await loadStoredRelations(tx, child, childRow)
      }
      row[name] = children
    } else if (relation.owned) {
      let found: Row | undefined
      if (row[from] != null) {
        ;[found] = await tx
          .select()
          .from(child.table)
          .where(eq(child.getColumn(to), row[from]))
      }
      if (found) await loadStoredRelations(tx, child, found)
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
  const hashColumn = getUserColumns(adapter, model)?.hashColumn
  for (const [key, value] of Object.entries(data)) {
    if (hidden.has(key)) continue
    // Only the server writes the hashes of users:
    if (key === hashColumn) continue
    // Forms send computed properties back, which nobody writes:
    if (Object.hasOwn(model.sqlProperties, key)) continue
    if (Object.hasOwn(model.getProperties, key)) continue
    if (key === model.versionProperty) continue
    if (isRoot && isPatch && key === model.idColumn) continue
    // The saves set the timestamps:
    if (model.timestamps && (key === 'createdAt' || key === 'updatedAt')) {
      continue
    }

    const relation = model.relations[key]
    if (relation) {
      if (!graph) continue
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
  tx: DrizzleDb,
  model: Model,
  rawBody: Row,
  { graph = false, fromClient = true, insertRelated = false } = {}
): Promise<any> {
  const input = fromClient
    ? stripWritableData(adapter, model, rawBody, { isPatch: false, graph })
    : rawBody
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
    const row = await saveGraph(ctx, model, undefined, validated)
    await flushAssetCounts(ctx)
    await flushDeletedCredentials(ctx)
    return row[model.idColumn]
  })
}

export async function patchRecord(
  adapter: DrizzleAdapter,
  tx: DrizzleDb,
  model: Model,
  id: any,
  rawBody: Row,
  {
    graph = false,
    delta = false,
    fromClient = true,
    nextVersion
  }: {
    graph?: boolean
    delta?: boolean
    fromClient?: boolean
    nextVersion?: Row
  } = {}
): Promise<any> {
  const input = fromClient
    ? stripWritableData(adapter, model, rawBody, { isPatch: true, graph })
    : rawBody
  // Empty deltas change nothing, so keep the version:
  if (!delta || !isEmpty(input)) {
    const hasRelations = (
      graph &&
      Object.keys(model.relations).some(name => name in input)
    )
    const stored = hasRelations
      ? await loadStoredGraph(tx, model, id)
      : (
          await tx
            .select()
            .from(model.table)
            .where(eq(model.getColumn(model.idColumn), id))
        )[0]
    if (!stored) throw createNotFoundError(model, id)

    checkRemoved(model, input, delta)
    const validated = await validateGraphData(adapter, tx, model, input, {
      patch: true,
      graph,
      trustedAssets: !fromClient
    })
    if (nextVersion) Object.assign(validated, nextVersion)

    const ctx: SaveContext = {
      adapter,
      tx,
      graph,
      delta,
      fromClient,
      insertRelated: false,
      addedAssetFiles: [],
      removedAssetKeys: [],
      importedFiles: [],
      deletedIds: new Map(),
      passwordChanges: []
    }

    await runSave(ctx, async () => {
      await saveGraph(ctx, model, stored, validated)
      await flushAssetCounts(ctx)
      await flushDeletedCredentials(ctx)
      flushPasswordChanges(ctx)
    })
  }
  return id
}

export async function deleteRecord(
  adapter: DrizzleAdapter,
  tx: DrizzleDb,
  model: Model,
  id: any
): Promise<number> {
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
}

// Plan all graph writes, schedule them in dependency order (rejecting unknown
// `#ref`s and unbreakable cycles before touching the database), then execute
// removals, scheduled write levels, deferred cycle-breaking keys, post-update
// deletions, and join-table links.
async function saveGraph(
  ctx: SaveContext,
  model: Model,
  stored: Row | undefined,
  body: Row
): Promise<Row> {
  const plan = await planGraph(ctx, model, stored, body)
  const { levels, deferred } = scheduleGraphWrites(plan.nodes)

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
        ? await writeUpdate(ctx, node.model, node.stored, values, node.body)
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

async function writeInsert(
  ctx: SaveContext,
  model: Model,
  values: Row,
  input: Row = values
): Promise<Row> {
  const { tx, adapter } = ctx
  await applyPassword(adapter, model, values, input)
  await importForeignAssets(ctx, model, values)
  collectRowAssetDiff(ctx, model, undefined, values)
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
    app: adapter.app
  })
  const [row] = await tx.insert(model.table).values(values).returning()
  await model.hooks['after:insert']?.({
    items: [row],
    inputs: [input],
    tx,
    app: adapter.app
  })
  return row
}

async function writeUpdate(
  ctx: SaveContext,
  model: Model,
  stored: Row,
  values: Row,
  input: Row = values
): Promise<Row> {
  const { tx, adapter } = ctx
  const passwordHash = await applyPassword(adapter, model, values, input)
  await importForeignAssets(ctx, model, values)
  collectRowAssetDiff(ctx, model, stored, values)
  // Graphs only save the rows whose values change, as Objection's `OnlyNeeded`:
  if (ctx.graph && isEmpty(getChanges(stored, values))) {
    return stored
  }
  const id = stored[model.idColumn]
  if (passwordHash) {
    ctx.passwordChanges.push({
      model,
      id: id as string | number,
      hash: passwordHash
    })
  }
  if (model.timestamps) {
    delete values.createdAt
  }
  const hookItem = { ...values, [model.idColumn]: id }
  await model.hooks['before:update']?.({
    items: [hookItem],
    inputs: [input],
    stored: [stored],
    tx,
    app: adapter.app
  })
  const { [model.idColumn]: _id, ...afterHook } = hookItem
  const changes = getChanges(stored, afterHook)
  let row: Row
  if (Object.keys(changes).length > 0) {
    if (model.timestamps) {
      changes.updatedAt = new Date()
    }
    const { versionProperty } = model
    if (versionProperty && !(versionProperty in changes)) {
      changes[versionProperty] = getChangedVersion(model)
    }
    const [updated] = await tx
      .update(model.table)
      .set(changes)
      .where(eq(model.getColumn(model.idColumn), id))
      .returning()
    row = { ...stored, ...updated }
  } else {
    row = stored
  }
  await model.hooks['after:update']?.({
    items: [row],
    inputs: [input],
    stored: [stored],
    tx,
    app: adapter.app
  })
  return row
}

async function applyLinkChange(ctx: SaveContext, change: PlannedLinkChange) {
  const { tx } = ctx
  const { parentNode, relation, stored, removedKeys, items } = change
  const { table, from, to, extras } = relation.through!
  const columns = getColumns(table) as Record<string, PgColumn>
  const parentKey = (parentNode.row ?? parentNode.stored!)[relation.from]
  const storedByTarget = new Map(stored.map(link => [link[to], link]))

  if (removedKeys.length > 0) {
    await tx
      .delete(table)
      .where(
        and(eq(columns[from], parentKey), inArray(columns[to], removedKeys))
      )
  }

  const toInsert: Row[] = []
  for (const item of items) {
    const targetKey = item.targetNode
      ? (item.targetNode.row ?? item.targetNode.stored!)[relation.to]
      : item.targetKey
    const existing = storedByTarget.get(targetKey)
    if (!existing) {
      toInsert.push({ [from]: parentKey, [to]: targetKey, ...item.extras })
    } else if (
      extras.some(
        key => key in item.extras && !equals(item.extras[key], existing[key])
      )
    ) {
      await tx
        .update(table)
        .set(item.extras)
        .where(and(eq(columns[from], parentKey), eq(columns[to], targetKey)))
    }
  }
  if (toInsert.length > 0) {
    await tx.insert(table).values(toInsert)
  }
}

async function deleteRow(ctx: SaveContext, model: Model, stored: Row) {
  const { tx, adapter } = ctx
  const id = stored[model.idColumn]

  await model.hooks['before:delete']?.({
    items: [stored],
    tx,
    app: adapter.app
  })

  // Record assets removed by this deletion.
  for (const { file } of getAssetFiles(model, stored)) {
    ctx.removedAssetKeys.push(file.key)
  }

  // 1. Delete child-FK owned rows & links BEFORE parent row.
  const parentFkOwnedOnes: { childModel: Model; storedChild: Row }[] = []
  for (const [name, relation] of Object.entries(model.relations)) {
    const childModel = relation.model
    if (relation.through) {
      const { table, from } = relation.through
      const columns = getColumns(table) as Record<string, PgColumn>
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
    app: adapter.app
  })
}

// The values that differ from those of the stored row:
function getChanges(stored: Row, values: Row) {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => !equals(value, stored[key]))
  )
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
  values: Row
) {
  const { adapter, tx } = ctx
  if (!adapter.assets || Object.keys(model.assets).length === 0) return
  const entries = getAssetFiles(model, values)
  if (entries.length === 0) return
  for (const [dataPath, group] of Object.entries(
    groupBy(entries, 'dataPath')
  )) {
    const config = model.assets[dataPath]
    const storage = adapter.app.getStorage(config.storage)!
    await addForeignAssets(
      adapter,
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
  const userColumns = getUserColumns(adapter, model)
  if (userColumns && typeof input.password === 'string') {
    const hash = await hashPassword(input.password)
    values[userColumns.hashColumn] = hash
    return hash
  }
  return null
}

// Keep the session of the request after the user changed their password, while
// ending their other sessions (rolled back by `session.commit()` on error):
function flushPasswordChanges(ctx: SaveContext) {
  const session = tryGetContext<DitoEnv>()?.var.session
  if (session) {
    for (const { model, id, hash } of ctx.passwordChanges) {
      session.refreshFingerprint(model.name, { id, hash })
    }
  }
}

function collectRowAssetDiff(
  ctx: SaveContext,
  model: Model,
  stored: Row | undefined,
  incoming: Row
) {
  if (Object.keys(model.assets).length === 0) return

  const remaining = stored
    ? getAssetFiles(model, stored).map(({ file }) => file.key)
    : []
  const nextFiles = getAssetFiles(
    model,
    stored ? { ...stored, ...incoming } : incoming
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
