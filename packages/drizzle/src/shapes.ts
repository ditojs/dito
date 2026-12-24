import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notInArray,
  operators,
  or,
  sql,
  type Column,
  type SQL
} from 'drizzle-orm'
import { isArray, isFunction, isPlainObject } from '@ditojs/utils'
import {
  resolveShape as resolveServerShape,
  type OrderEntry
} from '@ditojs/server/internal'
import type { Model, OrderDirection, Shape, Where } from './types.ts'

export function resolveShape(model: Model, shape: Shape | string): Shape {
  return resolveServerShape(model.name, model.shapes, shape)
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
        const converted: any = isArray(operand)
          ? operand.map(value => model.dialect.convertOperand(col, value))
          : model.dialect.convertOperand(col, operand)
        switch (op) {
          case 'eq':
            clauses.push(eq(col, converted))
            break
          case 'ne':
            clauses.push(ne(col, converted))
            break
          case 'gt':
            clauses.push(gt(col, converted))
            break
          case 'gte':
            clauses.push(gte(col, converted))
            break
          case 'lt':
            clauses.push(lt(col, converted))
            break
          case 'lte':
            clauses.push(lte(col, converted))
            break
          case 'like':
            clauses.push(model.dialect.like(col, operand))
            break
          case 'notLike':
            clauses.push(model.dialect.notLike(col, operand))
            break
          case 'ilike':
            clauses.push(model.dialect.ilike(col, operand))
            break
          case 'notIlike':
            clauses.push(model.dialect.notIlike(col, operand))
            break
          case 'in':
            clauses.push(inArray(col, converted))
            break
          case 'notIn':
            clauses.push(notInArray(col, converted))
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
      const col = getWhereColumn(model, key)
      clauses.push(eq(col, model.dialect.convertOperand(col, value)))
    }
  }
  return clauses.length > 1 ? and(...clauses) : clauses[0]
}

// Resolves a column or SQL computed property of the model for `WHERE` clauses.
// SQL properties are wrapped in parentheses so compound expressions (such as
// `a or b` or `case ... end`) keep their precedence when compared. Drizzle's
// comparison operators overload `Column` and `SQL` separately rather than as a
// union, so this widens the return type to `SQL` while preserving `Column`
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
  orderBy?: Record<string, OrderDirection> | OrderEntry[],
  getColumn: (key: string) => Column | SQL = key => model.getColumn(key)
): SQL[] {
  if (!orderBy) return []
  const entries = isArray(orderBy) ? orderBy : Object.entries(orderBy)
  return entries.map(([key, order]) => {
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
    return nulls ? model.dialect.orderNulls(base, col, nulls) : base
  })
}
