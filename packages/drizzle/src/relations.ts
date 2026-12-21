import {
  defineRelations,
  getColumns,
  type ExtractTablesWithRelations
} from 'drizzle-orm'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import type { AnyRelation } from 'drizzle-orm/relations'
import type {
  AnyModel,
  Model,
  ModelRelation,
  Where
} from './types.ts'

// The tables of the schema that the models were defined for:
type ModelsTables<TModels extends Record<string, AnyModel>> =
  TModels[keyof TModels] extends Model<any, any, infer TTables>
    ? TTables
    : never

type RelationsConfig<TModels extends Record<string, AnyModel>> = {
  [N in keyof TModels as TModels[N] extends Model<any, any, any, infer TKey>
    ? TKey
    : never]: TModels[N] extends Model<any, infer TRelations>
    ? TRelations
    : never
}

// The relations of all models, as `defineRelations()` of Drizzle types them
// for `drizzle()` and `db.query`:
export type ModelsRelations<TModels extends Record<string, AnyModel>> =
  ExtractTablesWithRelations<RelationsConfig<TModels>, ModelsTables<TModels>>

// Names the models after their keys, and defines the relations of all of
// them at once, so that Drizzle resolves those that are the inverse of
// another. The models then read their relations from its result.
export function setupModels<TModels extends Record<string, AnyModel>>(
  models: TModels
): ModelsRelations<TModels> {
  const allModels = Object.values(models)
  const schema = allModels[0]?.schema ?? {}
  const modelsByKey: Record<string, AnyModel> = {}
  const modelsByTable = new Map<string, AnyModel[]>()
  for (const [name, model] of Object.entries(models)) {
    if (model.schema !== schema) {
      throw new Error(`The model '${name}' is of another schema.`)
    }
    model.name = name
    // Keep the first model (or one defining relations) as the table's target:
    if (!Object.hasOwn(modelsByKey, model.tableName) || model.defineRelations) {
      modelsByKey[model.tableName] = model
    }
    const group = modelsByTable.get(model.tableName)
    if (group) {
      group.push(model)
    } else {
      modelsByTable.set(model.tableName, [model])
    }
  }

  const relations: Record<string, { relations: Record<string, AnyRelation> }> =
    defineRelations(schema, r =>
      Object.fromEntries(
        [...modelsByTable.entries()].map(([key, group]) => {
          const merged: Record<string, any> = {}
          for (const model of group) {
            for (const [relName, rel] of Object.entries(
              model.defineRelations?.(r) ?? {}
            )) {
              if (Object.hasOwn(merged, relName)) {
                throw new Error(
                  `Duplicate relation '${relName}' defined for table '${key}'.`
                )
              }
              merged[relName] = rel
            }
          }
          return [key, merged]
        })
      )
    )

  for (const model of allModels) {
    const key = model.tableName
    for (const name of model.ownedRelations) {
      if (!(name in relations[key].relations)) {
        throw new Error(
          `Unknown relation in \`ownedRelations\` of the model '${
            model.name
          }': ` +
          `'${name}'.`
        )
      }
    }
    model.relations = Object.fromEntries(
      Object.entries(relations[key].relations).map(([name, relation]) => {
        if (
          Object.hasOwn(model.columns, name) ||
          Object.hasOwn(model.sqlProperties, name) ||
          Object.hasOwn(model.getProperties, name)
        ) {
          throw new Error(
            `The relation '${name}' of the model '${model.name}' collides ` +
            'with a column or property of the same name.'
          )
        }
        const related = modelsByKey[relation.targetTableName]
        if (!related) {
          throw new Error(
            `The relation '${name}' of the model '${model.name}' leads to ` +
            `a table without a model: '${relation.targetTableName}'.`
          )
        }
        return [
          name,
          getModelRelation(
            model,
            name,
            relation,
            related,
            model.ownedRelations.includes(name)
          )
        ]
      })
    )
  }
  checkDepends(allModels)
  return relations as ModelsRelations<TModels>
}

// The `depends` of computed properties are paths through the relations of
// the models, which only now are all known. Computed values are evaluated
// after those that they depend on, which only works without cycles, also
// across models.
function checkDepends(models: AnyModel[]) {
  const trail: string[] = []
  const visit = (model: AnyModel, name: string) => {
    const node = `${model.name}.${name}`
    if (trail.includes(node)) {
      const cycle = [...trail.slice(trail.indexOf(node)), node]
      throw new Error(
        `Circular \`depends\` in the \`properties\` of the model ` +
        `'${model.name}': ${cycle.map(key => `'${key}'`).join(' -> ')}.`
      )
    }
    trail.push(node)
    for (const path of model.getProperties[name].depends) {
      const { model: reached, key } = resolveDepends(model, name, path)
      if (key in reached.getProperties) {
        visit(reached, key)
      }
    }
    trail.pop()
  }
  for (const model of models) {
    for (const name of Object.keys(model.getProperties)) {
      visit(model, name)
    }
  }
}

// Follows the path of a `depends` of the property through relations, to the
// model and key that it ends at.
function resolveDepends(model: AnyModel, name: string, path: string) {
  const fail = (message: string): never => {
    throw new Error(
      `The property '${name}' of the model '${model.name}' depends on ` +
      `'${path}': ${message}`
    )
  }
  const keys = path.split('.')
  let reached = model
  let via: ModelRelation | undefined
  for (const [index, key] of keys.entries()) {
    if (via?.through?.extras.includes(key)) {
      fail(`'${key}' is a column of the join table of '${via.name}'.`)
    }
    if (index < keys.length - 1) {
      if (!(key in reached.relations)) {
        fail(`'${key}' is no relation of the model '${reached.name}'.`)
      }
      via = reached.relations[key]
      reached = via.model
    } else if (
      !(key in reached.columns) &&
      !(key in reached.sqlProperties) &&
      !(key in reached.getProperties) &&
      !(key in reached.relations)
    ) {
      fail(
        `'${key}' is no column, property or relation of the model ` +
        `'${reached.name}'.`
      )
    }
  }
  return { model: reached, key: keys[keys.length - 1] }
}

// Whether the table of the model holds the key that refers to the related
// record. The foreign keys that the tables declare say it. Without any, unique
// columns on both ends, as in `documents.uid -> doc_meta.owner`, are the other
// way round, unless the relation leads to the related id.
function hasForeignKey(
  model: AnyModel,
  from: string,
  related: AnyModel,
  to: string
) {
  if (declaresForeignKey(model, from, related, to)) return true
  if (declaresForeignKey(related, to, model, from)) return false
  return (
    from !== model.idColumn &&
    (!model.getColumn(from).isUnique || to === related.idColumn)
  )
}

function declaresForeignKey(
  model: AnyModel,
  from: string,
  related: AnyModel,
  to: string
) {
  return getTableConfig(model.table).foreignKeys.some(foreignKey => {
    const reference = foreignKey.reference()
    return (
      reference.foreignTable === related.table &&
      reference.columns.length === 1 &&
      reference.columns[0].name === model.columns[from].name &&
      reference.foreignColumns[0].name === related.columns[to].name
    )
  })
}

function getModelRelation(
  model: AnyModel,
  name: string,
  relation: AnyRelation,
  related: AnyModel,
  owned: boolean
): ModelRelation {
  const { sourceColumns, targetColumns, through, throughTable } = relation
  const getKey = (columns: { _: { key: string } }[]) => {
    if (columns.length !== 1) {
      throw new Error(
        `Unsupported relation '${name}' of the model '${model.name}': ` +
        'only relations on one column.'
      )
    }
    return columns[0]._.key
  }
  const where = relation.where as Where | undefined
  const hasWhere = !!where && Object.keys(where).length > 0
  // Drizzle gives relations without a `where` that of their inverse, which
  // is a condition on the records of this model, not on the related ones:
  if (hasWhere && relation.isFilterReversed) {
    throw new Error(
      `Unsupported relation '${name}' of the model '${model.name}': ` +
      'its inverse has a `where`.'
    )
  }
  const from = getKey(sourceColumns)
  const to = getKey(targetColumns)
  let throughRelation: ModelRelation['through']
  if (through && throughTable) {
    const keys = [getKey(through.source), getKey(through.target)]
    throughRelation = {
      table: throughTable as PgTable,
      from: keys[0],
      to: keys[1],
      // The other columns of the join table. Those of the related model win
      // over them where they share a name:
      extras: Object.keys(getColumns(throughTable as PgTable)).filter(
        key => (
          !keys.includes(key) &&
          !Object.hasOwn(related.columns, key) &&
          !Object.hasOwn(related.sqlProperties, key) &&
          !Object.hasOwn(related.getProperties, key)
        )
      )
    }
  }
  const many = relation.relationType === 'many'
  return {
    name,
    model: related,
    many,
    owned,
    hasForeignKey: !many && !through && hasForeignKey(model, from, related, to),
    from,
    to,
    through: throughRelation,
    ...(hasWhere && { where })
  }
}
