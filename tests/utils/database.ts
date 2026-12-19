// tests/utils/database.ts
import type { Knex } from 'knex'

interface PropertyDefinition {
  type?: string
  primary?: boolean
  nullable?: boolean
  index?: boolean
  unique?: boolean | string
}

// Only what is used here, as the server's own tests pass the adapter of
// the sources, not the one that the package declares:
type TestApp = { adapter: { models: Record<string, any>; knex: Knex } }

export async function createTestDatabase(
  app: TestApp,
  ...modelClasses: any[]
) {
  const models = modelClasses.length
    ? modelClasses
    : Object.values(app.adapter.models)
  for (const modelClass of models) {
    const { properties } = modelClass.definition
    const { jsonAttributes } = modelClass
    await app.adapter.knex.schema.createTable(
      modelClass.tableName,
      (table: Knex.CreateTableBuilder) => {
        // Properties with the same string in `unique` share one constraint,
        // like in migrations:
        const uniqueComposites: Record<string, string[]> = {}
        for (const [name, property] of Object.entries(
          properties as Record<
            string,
            PropertyDefinition
          >
        )) {
          if (name === '#id' || name === '#ref') {
            continue
          }
          addColumn(table, name, property, jsonAttributes.includes(name))
          const { unique } = property
          if (typeof unique === 'string') {
            uniqueComposites[unique] ||= []
            uniqueComposites[unique].push(name)
          }
        }
        for (const columns of Object.values(uniqueComposites)) {
          table.unique(columns)
        }
      }
    )
  }
}

function addColumn(
  table: Knex.CreateTableBuilder,
  name: string,
  property: PropertyDefinition,
  isJson: boolean
) {
  // `jsonAttributes` also holds the properties without `type`, e.g. variants:
  const type = isJson ? 'json' : property.type
  let column: Knex.ColumnBuilder

  if (property.primary) {
    // Sessions have string ids, other models auto-incrementing integers:
    column =
      type === 'string'
        ? table.string(name).primary()
        : table.increments(name).primary()
    return column
  }

  switch (type) {
    case 'string':
      column = table.text(name)
      break
    case 'text':
      column = table.text(name)
      break
    case 'integer':
      column = table.integer(name)
      break
    case 'number':
      column = table.float(name)
      break
    case 'boolean':
      column = table.boolean(name)
      break
    case 'date':
      column = table.date(name)
      break
    case 'datetime':
      column = table.datetime(name)
      break
    case 'timestamp':
      column = table.timestamp(name)
      break
    case 'json':
      column = table.jsonb(name)
      break
    default:
      column = table.text(name)
  }

  if (property.nullable !== false) {
    column.nullable()
  } else {
    column.notNullable()
  }

  if (property.index) {
    column.index()
  }

  return column
}
