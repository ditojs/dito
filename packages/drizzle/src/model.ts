import {
  getColumns,
  type Column,
  type ExtractTablesFromSchema,
  type SQL,
  type Table
} from 'drizzle-orm'
import { getImpliedType, type Schema } from '@ditojs/schema'
import { HttpError } from '@ditojs/server'
import { isFunction } from '@ditojs/utils'
import { getDialect, type ColumnOf, type Dialect } from './dialects/index.ts'
import type {
  AnyModel,
  ColumnRule,
  GetProperty,
  Model,
  ModelDefinition,
  ModelShapes,
  PropertyDefinition,
  RelationsRecord,
  TableKeyOf,
  TableOf,
  ValidateContext
} from './types.ts'

export function defineModel<
  TSchema extends Record<string, unknown>,
  TTableName extends TableKeyOf<TSchema>,
  // NOTE: With `{}` as the default, TypeScript no longer infers the relations
  // once the names in `shapes` are checked against them.
  TRelations extends RelationsRecord = RelationsRecord,
  const TProperties extends Record<string, any> = {},
  const TShapes extends ModelShapes = {}
>(
  definition: ModelDefinition<
    TSchema,
    TTableName,
    TRelations,
    TProperties,
    TShapes
  >
): Model<
  TableOf<TSchema, TTableName>,
  string extends keyof TRelations ? {} : TRelations,
  ExtractTablesFromSchema<TSchema>,
  TTableName,
  TProperties,
  TShapes
> {
  const {
    schema,
    table: tableName,
    relations,
    ownedRelations = [],
    timestamps = false,
    assets = {},
    properties = {},
    shapes = {},
    validate,
    hooks = {}
  } = definition

  const table = schema[tableName] as TableOf<TSchema, TTableName>
  const dialect = getDialect(table)
  const columns = getColumns(table) as Record<
    string,
    ColumnOf<TableOf<TSchema, TTableName>>
  >
  const { rules, sqlProperties, getProperties, version, hidden, dates } =
    splitProperties(
      tableName,
      table,
      columns,
      dialect,
      properties as Record<string, PropertyDefinition | ColumnRule>
    )
  const idColumn = getIdColumn(tableName, table, columns, dialect)
  // The database fills in the id, and the saves the timestamps and the version:
  const filledColumns: string[] = [
    ...(dialect.isGeneratedId(columns[idColumn]) ? [idColumn] : []),
    ...(timestamps ? ['createdAt', 'updatedAt'] : []),
    ...(version ? [version] : [])
  ]

  const model: Model<
    TableOf<TSchema, TTableName>,
    any,
    ExtractTablesFromSchema<TSchema>,
    TTableName
  > = {
    schema,
    tableName,
    defineRelations: relations,
    ownedRelations,
    table,
    dialect,
    idColumn,
    columns,
    timestamps,
    versionProperty: version,
    hidden,
    dates,
    assets,
    sqlProperties,
    getProperties,
    shapes,
    columnSchemas: Object.fromEntries(
      Object.entries(columns).map(([key, column]) => [
        key,
        getColumnSchema(column, dialect, {
          ...(filledColumns.includes(key) && { required: false }),
          ...rules[key]
        })
      ])
    ),
    validate,
    hooks,
    // Until the adapter names the model, attaches itself, and resolves its
    // relations:
    adapter: undefined!,
    name: '',
    relations: {},
    getColumn(name: string) {
      if (!Object.hasOwn(columns, name)) {
        throw new Error(
          `Unknown column of the model '${model.name}': '${name}'.`
        )
      }
      return columns[name]
    }
  }
  return model
}

// Sorts the properties into the rules of columns and the properties that are
// computed, by who computes them, and checks what the model alone can tell:
// `setupModels()` checks `depends`, which may lead through relations.
function splitProperties(
  tableName: string,
  table: Table,
  columns: Record<string, Column>,
  dialect: Dialect,
  properties: Record<string, PropertyDefinition | ColumnRule>
) {
  const rules: Record<string, ColumnRule> = {}
  const sqlProperties: Record<string, SQL> = {}
  const getProperties: Record<string, GetProperty> = {}
  const versionProperties: string[] = []
  const hidden: string[] = []
  const dates: string[] = []
  const fail = (name: string, message: string): never => {
    throw new Error(
      `The property '${name}' of the model of the table '${tableName}' ` +
      message
    )
  }
  for (const [name, property] of Object.entries(properties)) {
    if (isComputed(property)) {
      if (Object.hasOwn(columns, name)) {
        fail(name, 'is named like a column, which only holds stored values.')
      }
      if ('version' in property && property.version) {
        fail(name, `cannot be the version: computed properties aren't stored.`)
      }
      if (property.hidden) {
        hidden.push(name)
      }
      if (property.sql && property.get) {
        fail(name, 'has both `sql` and `get`.')
      } else if (property.sql) {
        sqlProperties[name] = property.sql(table)
      } else {
        getProperties[name] = {
          depends: property.depends ?? [],
          get: property.get!
        }
      }
    } else if (Object.hasOwn(columns, name)) {
      if (property.nullable && columns[name].notNull) {
        fail(name, 'is `nullable`, but its column is not.')
      }
      rules[name] = property
      if (property.hidden) {
        hidden.push(name)
      }
      if (property.version) {
        versionProperties.push(name)
      }
      if (property.type === 'date') {
        dates.push(name)
      }
    } else {
      fail(name, 'is no column: add `sql` or `get` for a computed property.')
    }
  }
  // Columns of dates in `mode: 'date'` are dates without being marked:
  for (const [name, column] of Object.entries(columns)) {
    if (dialect.isDateColumn(column) && !dates.includes(name)) {
      dates.push(name)
    }
  }
  if (versionProperties.length > 1) {
    throw new Error(
      `Invalid version properties: ${versionProperties.join(', ')} in the ` +
      `model of the table '${tableName}'. Only one property can be the ` +
      'version.'
    )
  }
  const [version] = versionProperties
  // Versions count up, or are the time of the last change. Drizzle names the
  // kind of number and of string too, as in 'number int32':
  const versionColumn = version ? columns[version] : undefined
  const versionType = versionColumn?.dataType
  if (
    versionType && (
      dialect.isDateColumn(versionColumn) ||
      !/^(number u?int|object date$|string timestamp$)/.test(versionType)
    )
  ) {
    throw new Error(
      `Invalid version column '${version}' of type '${versionType}' in the ` +
      `model of the table '${tableName}'. Versions are integers or timestamps.`
    )
  }
  if (versionType && !versionType.startsWith('number')) {
    checkTimestamp({ tableName, columns, dialect }, version)
  }
  return { rules, sqlProperties, getProperties, version, hidden, dates }
}

// Times that the server compares need to be stored as it writes them:
export function checkTimestamp(
  {
    tableName,
    columns,
    dialect
  }: Pick<Model, 'tableName' | 'columns' | 'dialect'>,
  name: string
) {
  const advice = columns[name] && dialect.getTimestampAdvice(columns[name])
  if (advice) {
    throw new Error(
      `Invalid column '${name}' of the table '${tableName}': the time needs ` +
      `milliseconds, so ${advice}.`
    )
  }
}

function isComputed(
  property: PropertyDefinition | ColumnRule
): property is PropertyDefinition {
  return 'sql' in property || 'get' in property
}

// What the column says about its values: the type, whether they can be null,
// and whether inserts need them, which its rule can override. Defaults are the
// database's, so inserts leave the values with a default out.
function getColumnSchema(
  column: Column,
  dialect: Dialect,
  rule: ColumnRule = {}
): Schema<any, ValidateContext> {
  const [kind, subtype] = column.dataType.split(' ')
  const type =
    kind === 'number'
      ? /^number u?int/.test(column.dataType)
        ? 'integer'
        : 'number'
      : kind === 'string' || kind === 'boolean'
        ? kind
        : column.dataType === 'object date'
          ? 'datetime'
          : undefined
  const format = kind === 'string' && stringFormats[subtype]
  let value: ColumnValue = {
    ...(type && { type }),
    ...(format && { format }),
    ...(column.enumValues && { enum: column.enumValues }),
    ...(kind === 'string' && column.length && { maxLength: column.length })
  }
  // Array columns hold lists of these values, or lists of such lists:
  for (let depth = dialect.getArrayDepth(column); depth > 0; depth--) {
    value = { type: 'array', items: value }
  }
  return extendRule(rule, {
    ...value,
    ...(!column.notNull && { nullable: true }),
    ...(column.notNull && !column.hasDefault && { required: true })
  })
}

// Adds what the column says about a value to its rule, for lists also to the
// rules of their items:
function extendRule(
  rule: ValueSchema,
  { items: item, ...value }: ColumnValue
): ValueSchema {
  const { items, tuple } = rule
  return {
    ...value,
    ...rule,
    // Next to a `tuple`, only the rule adds `items`, which allow further ones:
    ...(item && (items || !tuple) && {
        items: extendItemRule(items ?? {}, item)
      }),
    ...(item && tuple && {
        tuple: tuple.map(rule => extendItemRule(rule, item))
      })
  }
}

// Rules of lists are complete where the column doesn't tell that there are any,
// as in `array().array()`, which Drizzle takes for a single list:
function extendItemRule(
  rule: ValueSchema | (() => ValueSchema),
  value: ColumnValue
) {
  const extend = (rule: ValueSchema) =>
    !value.items && (rule.type ?? getImpliedType(rule)) === 'array'
      ? rule
      : extendRule(rule, value)
  return isFunction(rule) ? () => extend(rule()) : extend(rule)
}

type ValueSchema = Schema<any, ValidateContext>
type ColumnValue = Omit<ValueSchema, 'items'> & { items?: ColumnValue }

// The formats of the strings that Drizzle names next to their type, as in
// 'string date':
const stringFormats: Record<string, string> = {
  date: 'date',
  time: 'time',
  timestamp: 'datetime',
  uuid: 'uuid'
}

// The primary key, which the column or the table declares:
function getIdColumn(
  tableName: string,
  table: Table,
  columns: Record<string, Column>,
  dialect: Dialect
) {
  const [primaryKey] = dialect.getTableConfig(table).primaryKeys
  const keys = Object.keys(columns).filter(
    key => (
      columns[key].primary ||
      primaryKey?.columns.some(column => column.name === columns[key].name)
    )
  )
  if (keys.length !== 1) {
    throw new Error(
      `Models need one primary key column, unlike the table '${tableName}'.`
    )
  }
  const [key] = keys
  const advice = dialect.getIdAdvice(columns[key])
  if (advice) {
    throw new Error(
      `Invalid id column '${key}' of the table '${tableName}': ${advice}.`
    )
  }
  return key
}

// The answer to ids that no record of the model has, as Objection's:
export function createNotFoundError(model: AnyModel, id: unknown) {
  return new HttpError(404, `'${model.name}' model with id ${id} not found`)
}
