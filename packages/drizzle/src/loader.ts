import { and, count, eq, getColumns, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { HttpError, type RequestContext } from '@ditojs/server'
import {
  checkRangeMaxRows,
  checkUnboundedMaxRows,
  type OrderEntry
} from '@ditojs/server/internal'
import { setAssetUrls } from './assets.ts'
import { markRecords } from './serialize.ts'
import {
  buildOrderBy,
  buildWhere,
  resolveShape,
  type OrderDirection
} from './shapes.ts'
import type {
  DrizzleDb,
  Model,
  ModelRelation,
  Row,
  Shape,
  Where
} from './types.ts'

// Narrows queries to some of the records of a model, such as those of a
// parent in a relation. Relations through a link table join it, and offer its
// columns as extras of the records, which shapes name like their own.
export interface RecordScope {
  condition: SQL
  join?: {
    table: PgTable
    on: SQL
    columns: Record<string, PgColumn>
  }
}

export interface FindManyOptions {
  shape?: Shape | string
  extraWhere?: Where[]
  scope?: RecordScope
  orderBy?: Record<string, OrderDirection> | OrderEntry[]
  range?: [number, number]
  limit?: number
  offset?: number
  maxRows?: number
  context?: RequestContext
}

// Loads the records of a shape with one query, and each of its relations
// with one more for the records of all parents, on `db.select()` of Drizzle.
export async function findMany(
  db: DrizzleDb,
  model: Model,
  {
    shape: find = {},
    extraWhere = [],
    scope,
    orderBy,
    range,
    limit,
    offset,
    maxRows = 1000,
    context
  }: FindManyOptions = {}
): Promise<Row[] | { results: Row[]; total: number }> {
  const shape = resolveShape(model, find)
  if (range && (limit !== undefined || offset !== undefined)) {
    throw new Error('Unable to combine `range` with `limit` or `offset`.')
  }
  if (range) {
    const [start, end] = range
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start
    ) {
      throw new Error(
        `Invalid \`range\`: [${start}, ${
          end
        }]. Expected non-negative integers [start, end] with start <= end.`
      )
    }
    checkRangeMaxRows(range, maxRows)
  }
  if (limit !== undefined) {
    if (!Number.isInteger(limit) || limit < 0) {
      throw new Error(
        `Invalid \`limit\`: ${limit}. Expected a non-negative integer.`
      )
    }
    if (limit > maxRows) {
      throw new HttpError(400, `Unable to list more than ${maxRows} rows.`)
    }
  }
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
    throw new Error(
      `Invalid \`offset\`: ${offset}. Expected a non-negative integer.`
    )
  }
  const checkMaxRows = (rows: Row[]) =>
    checkUnboundedMaxRows(rows.length, maxRows)
  const selection = getSelection(model, shape, scope?.join?.columns)

  let rows: Row[]
  let total: number | undefined
  if (shape.query) {
    if (scope) {
      throw new Error('Unable to narrow the records of a `query`.')
    }
    rows = await shape.query(db, context)
    const whereSql = and(
      buildWhere(model, shape.where),
      ...extraWhere.map(where => buildWhere(model, where))
    )
    const orderSql = buildOrderBy(model, orderBy ?? shape.orderBy, key =>
      getOrderColumn(model, key)
    )
    if (rows.length > 0 && (whereSql || orderSql.length > 0)) {
      const idColumn = model.getColumn(model.idColumn)
      const rowsById = new Map<unknown, Row[]>()
      for (const row of rows) {
        const id = row[model.idColumn]
        const list = rowsById.get(id)
        if (list) {
          list.push(row)
        } else {
          rowsById.set(id, [row])
        }
      }
      const matched: { id: unknown }[] = await db
        .select({ id: idColumn })
        .from(model.table)
        .where(and(isAnyOf(idColumn, [...rowsById.keys()]), whereSql))
        .orderBy(...orderSql)
      if (orderSql.length > 0) {
        rows = matched.flatMap(({ id }) => rowsById.get(id) ?? [])
      } else {
        const kept = new Set(matched.map(({ id }) => id))
        rows = rows.filter(row => kept.has(row[model.idColumn]))
      }
    }
    if (range) {
      total = rows.length
      rows = rows.slice(range[0], range[1] + 1)
    } else {
      const start = offset ?? 0
      const end = limit !== undefined ? start + limit : undefined
      if (start > 0 || end !== undefined) {
        rows = rows.slice(start, end)
      }
      checkMaxRows(rows)
    }
  } else {
    const whereSql = and(
      scope?.condition,
      buildWhere(model, shape.where),
      ...extraWhere.map(where => buildWhere(model, where))
    )
    const join = scope?.join
    const select = (fields: Record<string, unknown>) => {
      const query = db.select(fields).from(model.table).where(whereSql)
      return join ? query.innerJoin(join.table, join.on) : query
    }
    const query = select({ ...selection.fields, ...selection.extras }).orderBy(
      ...buildOrderBy(model, orderBy ?? shape.orderBy, key =>
        getOrderColumn(model, key, join?.columns)
      )
    )
    if (range) {
      const [start, end] = range
      const [fetched, [counted]] = await Promise.all([
        query.limit(end - start + 1).offset(start),
        select({ total: count() })
      ])
      rows = fetched
      total = Number(counted.total)
    } else {
      const bounded = offset !== undefined ? query.offset(offset) : query
      if (limit !== undefined) {
        rows = await bounded.limit(limit)
      } else if (maxRows !== Infinity) {
        rows = await bounded.limit(maxRows + 1)
        checkMaxRows(rows)
      } else {
        rows = await bounded
      }
    }
  }

  await loadRelations(db, rows, selection.relations)
  setComputedProperties(model, rows, selection)
  removeAdded(rows, selection)
  return range ? { results: rows, total: total! } : rows
}

export async function findById(
  db: DrizzleDb,
  model: Model,
  id: unknown,
  find: Shape | string = {},
  context?: RequestContext,
  scope?: RecordScope
): Promise<Row | undefined> {
  const shape = resolveShape(model, find)
  const where: Where = { [model.idColumn]: id as any }
  const rows = (await findMany(db, model, {
    shape: {
      ...shape,
      where: shape.where ? { AND: [shape.where, where] } : where
    },
    scope,
    maxRows: 1,
    context
  })) as Row[]
  return rows[0]
}

// Finds a record with one row of its id and some of its columns, without its
// relations, or nothing if it isn't one that the shape finds.
export async function findKeysById(
  db: DrizzleDb,
  model: Model,
  id: unknown,
  keys: string[] = [],
  find: Shape | string = {},
  scope?: RecordScope,
  context?: RequestContext
): Promise<Row | undefined> {
  const shape = resolveShape(model, find)
  if (shape.query) {
    if (scope) {
      throw new Error('Unable to narrow the records of a `query`.')
    }
    const queryRows = await shape.query(db, context)
    const matched = queryRows.find(row => row[model.idColumn] === id)
    if (!matched) return undefined
    if (!shape.where && keys.every(key => Object.hasOwn(matched, key))) {
      return matched
    }
  }
  const idColumn = model.getColumn(model.idColumn)
  const query = db
    .select(
      Object.fromEntries(
        [model.idColumn, ...keys].map(key => [key, model.getColumn(key)])
      )
    )
    .from(model.table)
  if (scope?.join) query.innerJoin(scope.join.table, scope.join.on)
  const [row] = await query
    .where(
      and(eq(idColumn, id), scope?.condition, buildWhere(model, shape.where))
    )
    .limit(1)
  return row
}

// Loads the relations in `relations` for all `parents` at once, side by side.
async function loadRelations(
  db: DrizzleDb,
  parents: Row[],
  relations: Selection['relations']
): Promise<void> {
  if (parents.length > 0) {
    await Promise.all(
      Object.values(relations).map(entry => loadRelation(db, parents, entry))
    )
  }
}

async function loadRelation(
  db: DrizzleDb,
  parents: Row[],
  { relation, shape, selection }: SelectedRelation
) {
  const { name, model, many, from, to, through } = relation
  const linkColumns = getLinkColumns(relation)
  // The related records hold the key of their parents, or their rows in the
  // join table do:
  const parentKey = through ? linkColumns[through.from] : model.getColumn(to)

  const groups = new Map<unknown, Row[]>()
  const values = [
    ...new Set(parents.map(parent => parent[from]).filter(key => key != null))
  ]
  if (values.length > 0) {
    let query = db
      .select({
        row: selection.fields,
        link: { ...selection.extras, key: parentKey }
      })
      .from(model.table)
    if (through) {
      query = query.innerJoin(
        through.table,
        eq(linkColumns[through.to], model.getColumn(to))
      )
    }
    const results: { row?: Row; link: Row }[] = await query
      .where(
        and(
          isAnyOf(parentKey, values),
          buildWhere(model, relation.where),
          buildWhere(model, shape.where)
        )
      )
      .orderBy(
        ...buildOrderBy(model, shape.orderBy, key =>
          getOrderColumn(model, key, getExtraColumns(relation))
        )
      )

    // Each result has a row of its own, so the parents of a record that
    // several of them link to don't share it, and each gets the values of
    // its own link. Without fields to select, there is no row yet:
    const rows = results.map(({ row = {}, link: { key, ...extras } }) => {
      const group = groups.get(key)
      if (group) {
        group.push(row)
      } else {
        groups.set(key, [row])
      }
      return Object.assign(row, extras)
    })
    await loadRelations(db, rows, selection.relations)
    setComputedProperties(model, rows, selection)
  }

  for (const parent of parents) {
    const group = groups.get(parent[from])
    parent[name] = many ? (group ?? []) : (group?.[0] ?? null)
  }
}

// Compare with a list in a single parameter, since Postgres takes at most 65535
// of them in a query, and `inArray()` needs one for each value:
function isAnyOf(column: PgColumn, values: unknown[]): SQL {
  const list = sql.param(values, {
    mapToDriverValue: (values: unknown[]) =>
      values.map(value => column.mapToDriverValue(value))
  })
  return sql`${column} = any(${list})`
}

function getRelation(model: Model, name: string) {
  const relation = Object.hasOwn(model.relations, name)
    ? model.relations[name]
    : undefined
  if (!relation) {
    throw new Error(
      `Unknown relation of the model '${model.name}': '${name}'.`
    )
  }
  return relation
}

// The columns of the join table of a relation, if it has one:
function getLinkColumns({ through }: ModelRelation) {
  return through ? (getColumns(through.table) as Record<string, PgColumn>) : {}
}

// The columns of the join table that records can be loaded through:
function getExtraColumns(relation: ModelRelation) {
  const linkColumns = getLinkColumns(relation)
  return Object.fromEntries(
    (relation.through?.extras ?? []).map(key => [key, linkColumns[key]])
  )
}

// What to select for the records of a shape.
interface Selection {
  fields: Record<string, PgColumn | SQL>
  // The columns of a join table that the shape names:
  extras: Record<string, PgColumn>
  // The properties that JavaScript computes, those that others depend on
  // first:
  computed: string[]
  // The relations to load: those of the shape, and those that properties
  // depend on, with what they select of their records:
  relations: Record<string, SelectedRelation>
  // What is loaded for relations and computed values, but not asked for:
  added: Set<string>
}

interface SelectedRelation {
  relation: ModelRelation
  shape: Shape
  selection: Selection
  // Whether the shape asks for the relation, or only properties depend on it:
  isAsked: boolean
}

// The `extraColumns` are those of the join table, that records can be loaded
// through.
function getSelection(
  model: Model,
  shape: Shape,
  extraColumns: Record<string, PgColumn> = {}
): Selection {
  const selection: Selection = {
    fields: {},
    extras: {},
    computed: [],
    relations: {},
    added: new Set()
  }

  // The relations of the shape come first, so that what properties depend on
  // merges into them:
  for (const [name, entry] of Object.entries(shape.with ?? {})) {
    addRelation(model, selection, name, entry)
  }
  const select = (key: string) => {
    if (!selectKey(model, selection, key, false)) {
      if (Object.hasOwn(extraColumns, key)) {
        selection.extras[key] = extraColumns[key]
      } else if (!shape.query) {
        // A `query` selects for itself, what it selects needs no column:
        throw new Error(
          `Unknown property of the model '${model.name}': '${key}'.`
        )
      }
    }
  }
  if (shape.properties) {
    for (const [key, value] of Object.entries(shape.properties)) {
      if (value !== true) {
        throw new Error(
          `Unsupported value of the property '${key}': only \`true\`.`
        )
      }
      select(key)
    }
  } else {
    for (const key of getDefaultKeys(model)) {
      select(key)
    }
  }
  return selection
}

function getDefaultKeys(model: Model) {
  return Object.keys(model.columns).filter(key => !model.hidden.includes(key))
}

// Adds the relation to the selection, with the key that its records are
// loaded by. Without an `entry` of the shape, properties depend on it, and it
// selects only what they need.
function addRelation(
  model: Model,
  selection: Selection,
  name: string,
  entry?: Shape | string | true
) {
  const relation = getRelation(model, name)
  const shape = resolveShape(
    relation.model,
    entry === undefined ? { properties: {} } : entry === true ? {} : entry
  )
  if (shape.query) {
    throw new Error(`Unsupported \`query\` in the shape of '${name}'.`)
  }
  selection.relations[name] = {
    relation,
    shape,
    selection: getSelection(relation.model, shape, getExtraColumns(relation)),
    isAsked: entry !== undefined
  }
  selectKey(model, selection, relation.from, true)
}

// Selects what a key stands for: a column, a property with what it depends on,
// or, if it is `isAdded` for others, a relation. Tells whether the model has
// such a key.
function selectKey(
  model: Model,
  selection: Selection,
  key: string,
  isAdded: boolean
): boolean {
  if (
    Object.hasOwn(selection.fields, key) ||
    selection.computed.includes(key)
  ) {
    if (!isAdded) selection.added.delete(key)
    return true
  }
  if (Object.hasOwn(model.columns, key)) {
    selection.fields[key] = model.columns[key]
  } else if (Object.hasOwn(model.sqlProperties, key)) {
    selection.fields[key] = model.sqlProperties[key]
  } else if (Object.hasOwn(model.getProperties, key)) {
    for (const path of model.getProperties[key].depends) {
      selectPath(model, selection, path)
    }
    selection.computed.push(key)
  } else if (isAdded && Object.hasOwn(model.relations, key)) {
    if (!Object.hasOwn(selection.relations, key)) {
      addRelation(model, selection, key)
    }
    // With its default columns, also where the shape asks for fewer:
    const { relation, selection: related } = selection.relations[key]
    for (const defaultKey of getDefaultKeys(relation.model)) {
      selectKey(relation.model, related, defaultKey, true)
    }
    return true
  } else {
    return false
  }
  if (isAdded) selection.added.add(key)
  return true
}

// Selects what a path of `depends` leads to, through the relations on its way.
function selectPath(model: Model, selection: Selection, path: string) {
  const [key, ...rest] = path.split('.')
  if (rest.length === 0) {
    selectKey(model, selection, key, true)
  } else {
    if (!Object.hasOwn(selection.relations, key)) {
      addRelation(model, selection, key)
    }
    const { relation, selection: related } = selection.relations[key]
    selectPath(relation.model, related, rest.join('.'))
  }
}

// Sets the current asset urls and computed properties of the rows, and marks
// them as the records that the serializer formats.
function setComputedProperties(
  model: Model,
  rows: Row[],
  { computed }: Selection
) {
  setAssetUrls(model, rows)
  markRecords(model, rows)
  for (const row of rows) {
    for (const name of computed) {
      row[name] = model.getProperties[name].get(row)
    }
  }
}

// Removes what was only loaded for computed properties and relations, once
// the properties of all levels are set.
function removeAdded(rows: Row[], { added, relations }: Selection) {
  for (const [name, { selection, isAsked }] of Object.entries(relations)) {
    if (isAsked) {
      // One or many records, or none:
      const related = rows.flatMap(row => row[name] ?? [])
      removeAdded(related, selection)
    }
  }
  const removed = [
    ...added,
    ...Object.keys(relations).filter(name => !relations[name].isAsked)
  ]
  if (removed.length > 0) {
    for (const row of rows) {
      for (const key of removed) {
        delete row[key]
      }
    }
  }
}

function getOrderColumn(
  model: Model,
  key: string,
  extraColumns: Record<string, PgColumn> = {}
) {
  if (Object.hasOwn(extraColumns, key)) return extraColumns[key]
  if (Object.hasOwn(model.sqlProperties, key)) return model.sqlProperties[key]
  return model.getColumn(key)
}
