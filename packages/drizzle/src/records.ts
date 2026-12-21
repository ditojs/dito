import { tryGetContext } from 'hono/context-storage'
import type { DitoEnv } from '@ditojs/server'
import type { DrizzleAdapter } from './adapter.ts'
import { findById, findMany } from './loader.ts'
import { createNotFoundError } from './model.ts'
import {
  deleteRecord as deleteRowRecord,
  insertRecord as insertRowRecord,
  patchRecord as patchRowRecord
} from './save.ts'
import type { AnyModel, DrizzleDb, Row, Shape } from './types.ts'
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
  const adapter = getAdapter(model)
  return database ?? tryGetContext<DitoEnv>()?.var.database ?? adapter.db
}

export async function fetchRecord(
  model: AnyModel,
  id: unknown,
  find?: Shape | string,
  { database }: { database?: DrizzleDb } = {}
): Promise<Row> {
  const db = getDatabase(model, database)
  const row = await findById(db, model, id, find)
  if (!row) throw createNotFoundError(model, id)
  return row
}

export type FetchRecordsOptions =
  | {
      database?: DrizzleDb
      range: [number, number]
      limit?: never
      offset?: never
    }
  | {
      database?: DrizzleDb
      limit?: number
      offset?: number
      range?: never
    }

export async function fetchRecords(
  model: AnyModel,
  find: Shape | string | undefined,
  options: {
    database?: DrizzleDb
    range: [number, number]
    limit?: never
    offset?: never
  }
): Promise<{ results: Row[]; total: number }>
export async function fetchRecords(
  model: AnyModel,
  find?: Shape | string,
  options?: {
    database?: DrizzleDb
    limit?: number
    offset?: number
    range?: never
  }
): Promise<Row[]>
export async function fetchRecords(
  model: AnyModel,
  find?: Shape | string,
  options?: FetchRecordsOptions
): Promise<Row[] | { results: Row[]; total: number }>
export async function fetchRecords(
  model: AnyModel,
  find?: Shape | string,
  { database, limit, offset, range }: FetchRecordsOptions = {}
): Promise<Row[] | { results: Row[]; total: number }> {
  const db = getDatabase(model, database)
  return findMany(db, model, {
    shape: find,
    limit,
    offset,
    range,
    maxRows: Infinity
  })
}

function runInTransaction<T>(
  adapter: DrizzleAdapter,
  db: DrizzleDb,
  fn: (tx: DrizzleDb) => Promise<T>
): Promise<T> {
  return db === adapter.db ? adapter.db.transaction(fn) : fn(db)
}

export async function insertRecord(
  model: AnyModel,
  data: Row,
  { database }: { database?: DrizzleDb } = {}
): Promise<any> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return runInTransaction(adapter, db, tx =>
    insertRowRecord(adapter, tx, model, data, {
      graph: true,
      fromClient: false
    })
  )
}

export async function patchRecord(
  model: AnyModel,
  id: unknown,
  data: Row,
  { database }: { database?: DrizzleDb } = {}
): Promise<any> {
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
  { database }: { database?: DrizzleDb } = {}
): Promise<number> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return runInTransaction(adapter, db, tx =>
    deleteRowRecord(adapter, tx, model, id)
  )
}

export async function validateRecord(
  model: AnyModel,
  data: Row,
  {
    patch = false,
    database
  }: {
    patch?: boolean
    database?: DrizzleDb
  } = {}
): Promise<Row> {
  const adapter = getAdapter(model)
  const db = getDatabase(model, database)
  return validateGraphData(adapter, db, model, data, {
    patch,
    graph: true,
    validateGraph: true,
    trustedAssets: true
  })
}
