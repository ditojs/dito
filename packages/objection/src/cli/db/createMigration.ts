import path from 'path'
import fs from 'fs/promises'
import pico from 'picocolors'
import {
  isObject,
  isArray,
  isString,
  deindent
} from '@ditojs/utils'
import {
  getRelationClass,
  getThroughPropertyName,
  isThroughRelationClass
} from '../../schema/relations.ts'
import { exists } from '../../utils/fs.ts'
import type { ObjectionAdapter } from '../../ObjectionAdapter.ts'
import type { ModelClass } from '../../models/Model.ts'
import type { PlainObject, SchemaObject } from '../../types.ts'

type Table = { tableName: string; statements: string[] }

const typeToKnex: Record<string, string> = {
  number: 'double',
  object: 'json',
  array: 'json',
  asset: 'json',
  color: 'string'
}

const defaultValues: Record<string, string> = {
  'now()': `knex.raw('CURRENT_TIMESTAMP')`
}

export async function createMigration(
  adapter: ObjectionAdapter,
  name: string,
  ...modelNames: string[]
) {
  const migrationDir = path.join(adapter.app.basePath, 'migrations')
  const models = modelNames.map(modelName => {
    const modelClass = adapter.models[modelName]
    if (!modelClass) {
      throw new Error(`Model class with name '${modelName}' does not exist`)
    }
    return modelClass
  })
  const tables: Table[] = []
  for (const modelClass of models) {
    await collectModelTables(modelClass, adapter, tables)
  }
  for (const modelClass of models) {
    await collectThroughTables(modelClass, adapter, tables)
  }
  const createTables: string[] = []
  const dropTables: string[] = []
  for (const { tableName, statements } of tables) {
    createTables.push(deindent`
      .createTable('${tableName}', table => {
        ${statements.join('\n')}
      })`)
    dropTables.unshift(deindent`
      .dropTableIfExists('${tableName}')`)
  }
  const getCode = (tables: string[]) =>
    tables.length > 0
      ? deindent`
      await knex.schema
        ${tables.join('\n')}`
      : ''
  const filename = `${getTimestamp()}_${name}.js`
  const file = path.join(migrationDir, filename)
  if (await exists(file)) {
    // This should never happen, but let's be on the safe side here:
    console.info(pico.red(`Migration '${filename}' already exists.`))
    return false
  } else {
    await fs.writeFile(
      file,
      deindent`
        /** @param {import('knex').Knex} knex */
        export async function up(knex) {
          ${getCode(createTables)}
        }

        /** @param {import('knex').Knex} knex */
        export async function down(knex) {
          ${getCode(dropTables)}
        }
      `
    )
    console.info(pico.cyan(`Migration '${filename}' successfully created.`))
    return true
  }
}

async function collectModelTables(
  modelClass: ModelClass,
  adapter: ObjectionAdapter,
  tables: Table[]
) {
  const tableName = adapter.normalizeIdentifier(modelClass.tableName)
  const { properties, relations } = modelClass.definition
  const statements: string[] = []
  tables.push({ tableName, statements })
  const uniqueComposites: Record<string, string[]> = {}
  for (const [name, property] of Object.entries<SchemaObject>(properties)) {
    // Skip the internal properties for Objection's #id and #ref references
    // that Dito.js adds to all models, see `definitions/properties.js`.
    const isGraphReferenceProperty = (
      name === modelClass.uidProp ||
      name === modelClass.uidRefProp
    )
    if (isGraphReferenceProperty) continue
    const column = adapter.normalizeIdentifier(name)
    let {
      description,
      type,
      specificType,
      unsigned,
      computed,
      nullable,
      required,
      primary,
      foreign,
      unique,
      index,
      default: _default
    } = property
    // Properties that reference definitions take their type from them:
    type ??= getReferencedType(properties, property.$ref)
    // Properties of model types hold their models as JSON:
    const knexType = typeToKnex[type] || (adapter.models[type] ? 'json' : type)
    if (!computed) {
      if (description) {
        statements.push(`// ${description.replace(/\s{2,}/g, ' ').trim()}`)
      }
      if (isString(unique)) {
        // To declare composite foreign keys as unique, you can give each
        // property the same string value in the `unique` keywords, e.g.:
        // `unique: 'customerId_name'
        // `String` objects convert to their keys:
        const composites = (
          uniqueComposites[unique as string] ||
          (uniqueComposites[unique as string] = [])
        )
        composites.push(column)
        unique = false
      }
      const statement: (string | false)[] = primary
        ? [
            type === 'integer'
              ? `table.increments('${column}').primary()`
              : `table.${knexType}('${column}').primary()`
          ]
        : specificType
          ? [`table.specificType('${column}', '${specificType}')`]
          : [`table.${knexType}('${column}')`]
      statement.push(
        unsigned && 'unsigned()',
        !primary && required && 'notNullable()',
        nullable && 'nullable()',
        unique && 'unique()',
        index && 'index()'
      )
      if (_default !== undefined) {
        let value = defaultValues[_default]
        if (!value) {
          value =
            isArray(_default) || isObject(_default)
              ? JSON.stringify(_default)
              : _default
          if (typeof value === 'string') {
            const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, `\\'`)
            value = `'${escaped}'`
          }
        }
        statement.push(`defaultTo(${value})`)
      }
      if (foreign) {
        for (const relation of Object.values<PlainObject>(relations)) {
          // TODO: Support composite keys for foreign references:
          // Use `asArray(from)`, `asArray(to)`
          const { from, to, owner } = relation
          const [fromClass, fromProperty] = from?.split('.') || []
          if (fromProperty === name) {
            if (fromClass !== modelClass.name) {
              throw Error(`Invalid relation declaration: ${relation}`)
            }
            const [toClass, toProperty] = to?.split('.') || []
            statement.push(
              '\n',
              `references('${adapter.normalizeIdentifier(toProperty)}')`,
              `inTable('${getTableName(adapter, toClass)}')`,
              // Only relations that aren't owners of their data should cascade
              // on delete.
              // TODO: Find the reverse relation of this in the other class and
              // only add `onDelete('CASCADE')` if that one's an owner.
              !owner && `onDelete('CASCADE')`
            )
          }
        }
      }
      statements.push(
        statement
          .filter(str => !!str)
          .join('.')
          .replace(/\.\n\./g, '\n  .')
      )
    }
  }
  for (const composites of Object.values(uniqueComposites)) {
    statements.push(
      `table.unique([${
        composites.map(column => `'${column}'`).join(', ')
      }])`
    )
  }
}

async function collectThroughTables(
  modelClass: ModelClass,
  adapter: ObjectionAdapter,
  tables: Table[]
) {
  const { relations } = modelClass.definition
  for (const relation of Object.values<PlainObject>(relations)) {
    const { from, to, inverse, through } = relation
    // Setting up the models validated their relations:
    const relationClass = getRelationClass(relation.relation)!
    if (isThroughRelationClass(relationClass) && !inverse && !through) {
      // TODO: Support composite keys for foreign references:
      // Use `asArray(from)`, `asArray(to)`
      const [fromClass, fromProperty] = from?.split('.') || []
      const [toClass, toProperty] = to?.split('.') || []
      const statements: string[] = []
      // See convertRelations()
      const tableName = adapter.normalizeIdentifier(`${fromClass}${toClass}`)
      const fromId = adapter.normalizeIdentifier(
        getThroughPropertyName(fromClass, fromProperty)
      )
      const toId = adapter.normalizeIdentifier(
        getThroughPropertyName(toClass, toProperty)
      )
      tables.push({ tableName, statements })
      statements.push(`table.increments('id').primary()`)
      statements.push(deindent`
        table.integer('${fromId}').unsigned().index()
          .references('${adapter.normalizeIdentifier(fromProperty)}')\\
          .inTable('${getTableName(adapter, fromClass)}')\\
          .onDelete('CASCADE')`)
      statements.push(deindent`
        table.integer('${toId}').unsigned().index()
          .references('${adapter.normalizeIdentifier(toProperty)}')\\
          .inTable('${getTableName(adapter, toClass)}')\\
          .onDelete('CASCADE')`)
    }
  }
}

function getTableName(adapter: ObjectionAdapter, modelName: string) {
  return adapter.normalizeIdentifier(
    adapter.getModel(modelName)?.tableName ?? modelName
  )
}

// Ensure that we have 2 places for each of the date segments.
function padDate(segment: number) {
  return segment.toString().padStart(2, '0')
}

// Get a date object in the correct format, without requiring a full out library
// like "moment.js".
function getTimestamp() {
  const d = new Date()
  return (
    d.getFullYear().toString() +
    padDate(d.getMonth() + 1) +
    padDate(d.getDate()) +
    padDate(d.getHours()) +
    padDate(d.getMinutes()) +
    padDate(d.getSeconds())
  )
}

function getReferencedType(
  properties: SchemaObject,
  $ref: string | undefined
): string | undefined {
  if ($ref) {
    const definition = findDefinition(properties, $ref)
    // Definitions without a type, e.g. with only `properties`, hold objects:
    return (
      definition?.type ??
      getReferencedType(properties, definition?.$ref) ??
      'object'
    )
  }
}

function findDefinition(
  schema: unknown,
  $ref: string,
  visited = new Set<object>()
): SchemaObject | null {
  if ((isObject(schema) || isArray(schema)) && !visited.has(schema)) {
    visited.add(schema)
    // Arrays hold no definitions:
    const definition = (schema as SchemaObject).definitions?.[$ref]
    if (definition) {
      return definition
    }
    for (const value of Object.values(schema)) {
      const definition = findDefinition(value, $ref, visited)
      if (definition) {
        return definition
      }
    }
  }
  return null
}
