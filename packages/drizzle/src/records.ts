import type { DrizzleAdapter } from './adapter.ts'
import { findById, findMany } from './loader.ts'
import { createNotFoundError } from './model.ts'
import type { IdOf, RecordData } from './recordData.ts'
import type {
  CheckedFind,
  RecordOf,
  ShapeNameOf,
  ShapeOf
} from './recordTypes.ts'
import type { Database } from './register.ts'
import {
  deleteRecord as deleteRowRecord,
  insertRecord as insertRowRecord,
  patchRecord as patchRowRecord
} from './save.ts'
import type {
  AnyModel,
  DrizzleDb,
  Row,
  Shape
} from './types.ts'
import { validateGraphData } from './validation.ts'

function getAdapter(model: AnyModel): DrizzleAdapter {
  if (!model.adapter) {
    throw new Error(
      `Unable to use '${
        model.name || model.tableName
      }' before it is registered with an adapter.`
    )
  }
  return model.adapter
}

function getDatabase(model: AnyModel, database?: DrizzleDb): DrizzleDb {
  return database ?? getAdapter(model).getRequestDatabase()
}

// NOTE: Without an overload of its own, a missing `find` would be told from the
// type of an optional one, which TypeScript infers without its `undefined`.
export function fetchRecord<TModel extends AnyModel>(
  model: TModel,
  id: unknown
): Promise<RecordOf<TModel>>
export function fetchRecord<
  TModel extends AnyModel,
  const TFind extends ShapeOf<TModel> | ShapeNameOf<TModel> | undefined
>(
  model: TModel,
  id: unknown,
  find: TFind & CheckedFind<TModel, TFind>,
  options?: { database?: Database }
): Promise<RecordOf<TModel, TFind>>
export async function fetchRecord(
  model: AnyModel,
  id: unknown,
  find?: Shape | string,
  { database }: { database?: Database } = {}
): Promise<Row> {
  const db = getDatabase(model, database)
  const row = await findById(db, model, id, find)
  if (!row) throw createNotFoundError(model, id)
  return row
}

export function fetchRecords<TModel extends AnyModel>(
  model: TModel
): Promise<RecordOf<TModel>[]>
export function fetchRecords<
  TModel extends AnyModel,
  const TFind extends ShapeOf<TModel> | ShapeNameOf<TModel> | undefined
>(
  model: TModel,
  find: TFind & CheckedFind<TModel, TFind>,
  options?: { database?: Database; limit?: number; offset?: number }
): Promise<RecordOf<TModel, TFind>[]>
export async function fetchRecords(
  model: AnyModel,
  find?: Shape | string,
  {
    database,
    limit,
    offset
  }: {
    database?: Database
    limit?: number
    offset?: number
  } = {}
): Promise<Row[]> {
  const db = getDatabase(model, database)
  return findMany(db, model, {
    shape: find,
    limit,
    offset,
    maxRows: Infinity
  }) as Promise<Row[]>
}

function runInTransaction<T>(
  adapter: DrizzleAdapter,
  db: DrizzleDb,
  fn: (tx: DrizzleDb) => Promise<T>
): Promise<T> {
  return db === adapter.db ? adapter.db.transaction(fn) : fn(db)
}

export async function insertRecord<TModel extends AnyModel>(
  model: TModel,
  data: RecordData<NoInfer<TModel>>,
  { database }: { database?: Database } = {}
): Promise<IdOf<TModel>> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return runInTransaction(adapter, db, tx =>
    insertRowRecord(adapter, tx, model, data, {
      graph: true,
      fromClient: false
    })
  )
}

export async function patchRecord<TModel extends AnyModel, TId>(
  model: TModel,
  id: TId,
  data: RecordData<NoInfer<TModel>>,
  { database }: { database?: Database } = {}
): Promise<TId> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return runInTransaction(adapter, db, tx =>
    patchRowRecord(adapter, tx, model, id, data, {
      graph: true,
      fromClient: false
    })
  )
}

export async function deleteRecord(
  model: AnyModel,
  id: unknown,
  { database }: { database?: Database } = {}
): Promise<number> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return runInTransaction(adapter, db, tx =>
    deleteRowRecord(adapter, tx, model, id)
  )
}

export async function validateRecord<TModel extends AnyModel>(
  model: TModel,
  data: Row,
  {
    patch = false,
    database
  }: {
    patch?: boolean
    database?: Database
  } = {}
): Promise<RecordData<TModel>> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return validateGraphData(adapter, db, model, data, {
    patch,
    graph: true,
    validateGraph: true,
    trustedAssets: 'all'
  }) as Promise<RecordData<TModel>>
}
