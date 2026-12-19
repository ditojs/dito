import type { RequestContext } from '@ditojs/server'
import { isArray, isFunction, isPlainObject, isString } from '@ditojs/utils'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'

type Operand = string | number | boolean | Date

interface Operators {
  eq?: Operand
  ne?: Operand
  gt?: Operand
  gte?: Operand
  lt?: Operand
  lte?: Operand
  like?: string
  notLike?: string
  ilike?: string
  notIlike?: string
  in?: Operand[]
  notIn?: Operand[]
  isNull?: true
  isNotNull?: true
}

// The conditions of a shape, by the names of properties. Those of one object
// all have to hold:
export interface Where {
  AND?: Where[]
  OR?: Where[]
  NOT?: Where
  [property: string]: Operand | Operators | Where | Where[] | undefined
}

// What a query finds and loads, as plain data close to the relational queries
// of Drizzle:
export interface Shape {
  // The properties to load, or all without it:
  properties?: Record<string, true>
  // The relations to load, each with its own shape, the name of one of the
  // shapes of its model, or `true` for all of it:
  with?: Record<string, Shape | string | true>
  where?: Where
  orderBy?: Record<string, 'asc' | 'desc'>
  // Changes the query of Objection, for what the data can't say:
  query?: (query: QueryBuilder<any>) => void
}

// Says what the queries of a model controller find and load, such as only
// the records of the user, with their relations:
export type Find =
  | Shape
  | string
  | ((context: RequestContext) => Shape | string)

// The shapes that a model names in its `static shapes`, as functions where
// they depend on when they are used:
export type ModelShapes = Record<string, Shape | (() => Shape)>

const operators: Record<string, string> = {
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  like: 'like',
  notLike: 'not like'
}

// The shape that `shape` names among the shapes of `model`, or `shape` itself:
export function resolveShape(model: typeof Model, shape: Shape | string) {
  if (isString(shape)) {
    const { shapes = {} } = model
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
  model: typeof Model,
  find: Find | undefined,
  context: RequestContext
) {
  return find === undefined
    ? undefined
    : resolveShape(model, isFunction(find) ? find(context) : find)
}

// The shape of an action with a `find` of its own: the action's shape as it
// is, within the records that `where` of the controller finds. Without one,
// the action takes the shape of the controller.
export function mergeShapes(first: Shape = {}, second?: Shape): Shape {
  return second
    ? first.where
      ? {
          ...second,
          where: second.where
            ? { AND: [first.where, second.where] }
            : first.where
        }
      : second
    : first
}

export function applyShape<Q extends QueryBuilder<any>>(
  query: Q,
  shape: Shape | string
): Q {
  const {
    properties,
    with: relations = {},
    where,
    orderBy = {},
    query: changeQuery,
    ...others
  } = resolveShape(query.modelClass(), shape)
  const [key] = Object.keys(others)
  if (key) {
    throw new Error(`Unsupported key in the shape of a query: '${key}'.`)
  }
  // Name the table, as joins of `query` can have columns of the same names:
  const table = query.tableRefFor(query.modelClass())
  const getColumn = (property: string) => `${table}.${property}`
  if (properties) {
    for (const [property, value] of Object.entries(properties)) {
      if (value !== true) {
        throw new Error(
          `Unsupported value of the property '${property}': only \`true\`.`
        )
      }
    }
    query.select(Object.keys(properties).map(getColumn))
  }
  if (where) {
    applyWhere(query, where, getColumn)
  }
  for (const [property, direction] of Object.entries(orderBy)) {
    query.orderBy(getColumn(property), direction)
  }
  for (const [name, relation] of Object.entries(relations)) {
    const shape = relation === true ? {} : relation
    if (!isPlainObject(shape) && !isString(shape)) {
      throw new Error(`Invalid shape of the relation '${name}'.`)
    }
    query
      .withGraph(name)
      .modifyGraph<Model>(name, related => {
        applyShape(related, shape)
      })
  }
  changeQuery?.(query)
  return query
}

function applyWhere(
  query: QueryBuilder<any>,
  where: Where,
  getColumn: (property: string) => string
) {
  const group = (part: Where) => (query: QueryBuilder<any>) =>
    applyWhere(query, part, getColumn)
  // The values are checked here, whatever their types say:
  for (const [key, value] of Object.entries<any>(where)) {
    if (key === 'AND') {
      for (const part of value) {
        query.where(group(part))
      }
    } else if (key === 'OR') {
      if (value.length === 0) {
        query.whereRaw('1 = 0')
      } else {
        query.where(query => {
          for (const part of value) {
            query.orWhere(group(part))
          }
        })
      }
    } else if (key === 'NOT') {
      if (
        (isArray(value) && value.length === 0) ||
        (isPlainObject(value) && Object.keys(value).length === 0)
      ) {
        query.whereRaw('1 = 0')
      } else {
        query.whereNot(group(value))
      }
    } else if (isPlainObject(value)) {
      for (const [operator, operand] of Object.entries<any>(value)) {
        const column = getColumn(key)
        checkOperand(key, operand)
        if (operator === 'in') {
          query.whereIn(column, operand)
        } else if (operator === 'notIn') {
          query.whereNotIn(column, operand)
        } else if (operator === 'isNull' && operand === true) {
          query.whereNull(column)
        } else if (operator === 'isNotNull' && operand === true) {
          query.whereNotNull(column)
        } else if (
          (operator === 'ilike' || operator === 'notIlike') &&
          typeof operand === 'string'
        ) {
          applyIlike(query, column, operand, {
            negate: operator === 'notIlike'
          })
        } else if (operator in operators && !isArray(operand)) {
          query.where(column, operators[operator], operand)
        } else {
          throw new Error(
            `Unsupported condition on '${key}': '${operator}'.`
          )
        }
      }
    } else if (isArray(value)) {
      throw new Error(`Invalid value to compare '${key}' with: use \`in\`.`)
    } else {
      checkOperand(key, value)
      query.where(getColumn(key), value)
    }
  }
}

// Match a column case-insensitively across dialects: PostgreSQL uses `ILIKE`,
// while other databases lower both sides and declare the backslash escape.
export function applyIlike(
  query: QueryBuilder<any>,
  column: string,
  pattern: string,
  { negate = false, or = false } = {}
) {
  if (query.isPostgreSQL()) {
    query[or ? 'orWhere' : 'where'](
      column,
      negate ? 'not ilike' : 'ilike',
      pattern
    )
  } else {
    // Only PostgreSQL escapes with backslashes by default:
    query[or ? 'orWhereRaw' : 'whereRaw'](
      `LOWER(??) ${negate ? 'NOT LIKE' : 'LIKE'} ? ESCAPE ?`,
      [column, pattern.toLowerCase(), '\\']
    )
  }
}

// Conditions without a value would find all records, and `null` none:
function checkOperand(property: string, operand: unknown) {
  if (operand == null) {
    throw new Error(
      `Invalid value to compare '${property}' with: ${operand}. ` +
      'Use `isNull` for records without a value.'
    )
  }
}

// The shape to check that a record is one that `shape` finds: its conditions
// decide that, not what it selects and loads.
export function getCheckShape(model: typeof Model, shape: Shape = {}): Shape {
  return {
    properties: Object.fromEntries(
      model.getIdPropertyArray().map(name => [name, true])
    ),
    where: shape.where
  }
}
