import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  not,
  notIlike,
  notInArray,
  notLike,
  operators,
  or,
  sql,
  type SQL
} from 'drizzle-orm'
import { isArray, isFunction, isPlainObject, isString } from '@ditojs/utils'
import type { PgColumn } from 'drizzle-orm/pg-core'
import type { RequestContext } from '@ditojs/server'
import type { Find, Model, OrderDirection, Shape, Where } from './types.ts'

// The shape that `shape` names among the shapes of `model`, or `shape` itself:
export function resolveShape(model: Model, shape: Shape | string): Shape {
  if (isString(shape)) {
    const { shapes } = model
    if (!Object.hasOwn(shapes, shape)) {
      throw new Error(`Unknown shape of the model '${model.name}': '${shape}'.`)
    }
    const named = shapes[shape]
    return isFunction(named) ? named() : named
  } else {
    return shape
  }
}

export function resolveFind(
  model: Model,
  find: Find | undefined,
  context: RequestContext
): Shape | undefined {
  return find === undefined
    ? undefined
    : resolveShape(model, isFunction(find) ? find(context) : find)
}

// Whether the shape finds only some of the records of its model:
export function hasFilter(shape: Shape | undefined): boolean {
  return !!(shape?.where || shape?.query)
}

// The shape of an action with a `find` of its own: the action's shape as it
// is, within the records that `where` of the controller finds, or its `query`
// if the action has none. Without a shape, the action takes the one of the
// controller.
export function mergeShapes(first: Shape = {}, second?: Shape): Shape {
  if (!second) return first
  const where =
    first.where && second.where
      ? { AND: [first.where, second.where] }
      : (second.where ?? first.where)
  const query = second.query ?? first.query
  return {
    ...second,
    ...(where && { where }),
    ...(query && { query })
  }
}

// Compiles Dito's plain-data `Where` directly to Drizzle SQL expressions.
export function buildWhere(model: Model, where?: Where): SQL | undefined {
  if (!where) return undefined
  const clauses: SQL[] = []
  for (const [key, value] of Object.entries<any>(where)) {
    if (key === 'AND') {
      if (!isArray(value)) {
        throw new Error(`Invalid 'AND' condition: expected an array.`)
      }
      const sub = (value as Where[])
        .map(part => buildWhere(model, part))
        .filter((s): s is SQL => s !== undefined)
      if (sub.length > 0) clauses.push(and(...sub)!)
    } else if (key === 'OR') {
      if (!isArray(value)) {
        throw new Error(`Invalid 'OR' condition: expected an array.`)
      }
      // Without conditions to meet, no record meets them:
      if (value.length === 0) {
        clauses.push(sql`false`)
      } else {
        const parts = (value as Where[]).map(part => buildWhere(model, part))
        // An unrestricted branch (`A OR TRUE`) short-circuits to `TRUE`:
        if (parts.every((s): s is SQL => s !== undefined)) {
          clauses.push(or(...parts)!)
        }
      }
    } else if (key === 'RAW') {
      if (value == null) {
        throw new Error(`Invalid 'RAW' condition: ${value}.`)
      }
      clauses.push(isFunction(value) ? value(model.table, operators) : value)
    } else if (key === 'NOT') {
      if (value == null) {
        throw new Error(`Invalid 'NOT' condition: ${value}.`)
      }
      if (
        (isArray(value) && value.length === 0) ||
        (isPlainObject(value) && Object.keys(value).length === 0)
      ) {
        clauses.push(sql`false`)
      } else {
        const sub = buildWhere(model, value as Where)
        clauses.push(sub ? not(sub) : sql`false`)
      }
    } else if (isPlainObject(value)) {
      const col = getWhereColumn(model, key)
      for (const [op, operand] of Object.entries<any>(value)) {
        if (operand == null) {
          throw new Error(
            `Invalid value to compare '${key}' with: ${
              operand
            }. Use \`isNull\`.`
          )
        }
        switch (op) {
          case 'eq':
            clauses.push(eq(col, operand))
            break
          case 'ne':
            clauses.push(ne(col, operand))
            break
          case 'gt':
            clauses.push(gt(col, operand))
            break
          case 'gte':
            clauses.push(gte(col, operand))
            break
          case 'lt':
            clauses.push(lt(col, operand))
            break
          case 'lte':
            clauses.push(lte(col, operand))
            break
          case 'like':
            clauses.push(like(col, operand))
            break
          case 'notLike':
            clauses.push(notLike(col, operand))
            break
          case 'ilike':
            clauses.push(ilike(col, operand))
            break
          case 'notIlike':
            clauses.push(notIlike(col, operand))
            break
          case 'in':
            clauses.push(inArray(col, operand))
            break
          case 'notIn':
            clauses.push(notInArray(col, operand))
            break
          case 'isNull':
            if (operand !== true)
              throw new Error(`Unsupported isNull: ${operand}`)
            clauses.push(isNull(col))
            break
          case 'isNotNull':
            if (operand !== true)
              throw new Error(`Unsupported isNotNull: ${operand}`)
            clauses.push(isNotNull(col))
            break
          default:
            throw new Error(`Unsupported condition on '${key}': '${op}'.`)
        }
      }
    } else if (isArray(value)) {
      throw new Error(`Invalid value to compare '${key}' with: use \`in\`.`)
    } else {
      if (value == null) {
        throw new Error(
          `Invalid value to compare '${key}' with: ${value}. Use \`isNull\`.`
        )
      }
      clauses.push(eq(getWhereColumn(model, key), value))
    }
  }
  return clauses.length > 1 ? and(...clauses) : clauses[0]
}

// Resolves a column or SQL computed property of the model for `WHERE` clauses.
// SQL properties are wrapped in parentheses so compound expressions (such as
// `a or b` or `case ... end`) keep their precedence when compared. Drizzle's
// comparison operators overload `Column` and `SQL` separately rather than as a
// union, so this widens the return type to `SQL` while preserving `PgColumn`
// values at runtime.
function getWhereColumn(model: Model, key: string): SQL {
  return (

      Object.hasOwn(model.sqlProperties, key)
        ? sql`(${model.sqlProperties[key]})`
        : model.getColumn(key)

  ) as SQL
}

export type { OrderDirection }

// Records are also ordered by the `extras` of their model and by columns of
// their join table, which `getColumn` finds.
export function buildOrderBy(
  model: Model,
  orderBy?: Record<string, OrderDirection>,
  getColumn: (key: string) => PgColumn | SQL = key => model.getColumn(key)
): SQL[] {
  if (!orderBy) return []
  return Object.entries(orderBy).map(([key, order]) => {
    const col = getColumn(key)
    const parts = order.trim().split(/\s+/)
    const [dir, nulls] = parts
    if (
      (dir !== 'asc' && dir !== 'desc') ||
      (nulls !== undefined && nulls !== 'first' && nulls !== 'last') ||
      parts.length > 2
    ) {
      throw new Error(`Invalid order direction for '${key}': '${order}'.`)
    }
    const base = dir === 'desc' ? desc(col) : asc(col)
    return nulls === 'first'
      ? sql`${base} nulls first`
      : nulls === 'last'
        ? sql`${base} nulls last`
        : base
  })
}
