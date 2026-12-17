import {
  isObject,
  isArray,
  asArray,
  mapConcurrently,
  normalizeDataPath
} from '@ditojs/utils'
import { QueryBuilder } from 'objection'
import { collectExpressionPaths, expressionPathToString } from './expression.ts'
import { GraphError } from '../errors/index.ts'
import type * as objection from 'objection'
import type {
  Id,
  Model,
  ModelClass,
  ModelOptions,
  Relation
} from '../models/Model.ts'
import type { OrArrayOf, PlainObject } from '../types.ts'

// objection's private API to parse relation expressions:
/** @internal */
declare module 'objection' {
  namespace QueryBuilder {
    function parseRelationExpression(expr: unknown): PlainObject
  }
}

// The models that relations are parsed into, by their data:
type ParseOptions = ModelOptions & { cache?: Map<object, unknown> }
type ModelData = OrArrayOf<PlainObject> | null | undefined
// Graphs hold models, or data of any shape that `ensureModelGraph()` converts:
type ModelGraph = any

// Similar to Objection's private `modelClass.ensureModel(model)`:
export function ensureModel(
  modelClass: ModelClass,
  model: PlainObject | null | undefined,
  options?: ParseOptions
) {
  return !model
    ? null
    : model instanceof modelClass
      ? parseRelationsIntoModelInstances(model, model, options)
      : modelClass.fromJson(model, options)
}

// Similar to Objection's private `modelClass.ensureModelArray(data)`:
export function ensureModelArray(
  modelClass: ModelClass,
  data: ModelData,
  options?: ParseOptions
) {
  return data
    ? asArray(data).map(model => ensureModel(modelClass, model, options))
    : []
}

// Graphs often come from clients, who must not relate or delete through them.
// Fetched graphs repeat shared models in many places, so each model is checked
// once, at its first data path:
export function rejectGraphControlProps(
  modelClass: ModelClass,
  graph: unknown,
  dataPath: (string | number)[] = [],
  checked = new WeakSet<object>()
) {
  if (isArray(graph)) {
    graph.forEach((model, index) =>
      rejectGraphControlProps(modelClass, model, [...dataPath, index], checked)
    )
  } else if (isObject(graph) && !checked.has(graph)) {
    checked.add(graph)
    for (const prop of [
      modelClass.dbRefProp,
      modelClass.graphUnrelateProp,
      modelClass.graphDeleteProp
    ]) {
      if (prop in graph) {
        throw createControlPropError(prop, dataPath)
      }
    }
    for (const { name, relatedModelClass } of Object.values(
      modelClass.getRelations()
    )) {
      rejectGraphControlProps(
        relatedModelClass,
        graph[name],
        [...dataPath, name],
        checked
      )
    }
  }
}

export function createControlPropError(
  prop: string,
  dataPath: (string | number)[] = []
) {
  // The indices of arrays are joined into the path like its keys:
  const path = normalizeDataPath(dataPath as string[])
  return new GraphError(
    `Unsupported graph control property '${prop}'${
      path ? ` at '${path}'` : ''
    }.`
  )
}

// Converts a model graph to model instances, preserving its shape: A single
// model stays single, and arrays of model instances are returned unchanged.
function ensureModelGraph(
  modelClass: ModelClass,
  modelGraph: ModelData,
  options: ParseOptions
) {
  if (isArray(modelGraph)) {
    const models = ensureModelArray(modelClass, modelGraph, options)
    return models.every((model, index) => model === modelGraph[index])
      ? modelGraph
      : models
  }
  return modelGraph ? ensureModel(modelClass, modelGraph, options) : modelGraph
}

function parseRelationsIntoModelInstances(
  model: Model,
  json: PlainObject,
  options: ParseOptions = {}
) {
  if (!options.cache) {
    options = { ...options, cache: new Map() }
  }
  options.cache!.set(json, model)

  for (const relationName of model.constructor.getRelationNames()) {
    const jsonRelation = json[relationName]
    if (jsonRelation !== undefined) {
      const relation = model.constructor.getRelation(relationName)
      const parsedRelation = parseRelation(jsonRelation, relation, options)
      if (parsedRelation !== jsonRelation) {
        model[relation.name] = parsedRelation
      }
    }
  }

  return model
}

function parseRelation(
  json: unknown,
  relation: Relation,
  options: ParseOptions
) {
  return isArray(json)
    ? parseRelationArray(json, relation, options)
    : parseRelationObject(json, relation, options)
}

function parseRelationArray(
  json: unknown[],
  relation: Relation,
  options: ParseOptions
) {
  const models = new Array<unknown>(json.length)
  let changed = false
  for (let i = 0, l = json.length; i < l; i++) {
    const model = parseRelationObject(json[i], relation, options)
    changed ||= model !== json[i]
    models[i] = model
  }
  return changed ? models : json
}

function parseRelationObject(
  json: unknown,
  relation: Relation,
  options: ParseOptions
) {
  if (isObject(json)) {
    const modelClass = relation.relatedModelClass
    // Set up by `parseRelationsIntoModelInstances()`:
    let model = options.cache!.get(json)
    if (model === undefined) {
      if (json instanceof modelClass) {
        model = parseRelationsIntoModelInstances(json, json, options)
      } else {
        model = modelClass.fromJson(json, options)
      }
    }
    return model
  }
  return json
}

export function filterGraph(
  rootModelClass: ModelClass,
  modelGraph: ModelGraph,
  expr: string | PlainObject
) {
  expr = QueryBuilder.parseRelationExpression(expr)
  modelGraph = ensureModelGraph(rootModelClass, modelGraph, {
    skipValidation: true
  })
  for (const model of asArray(modelGraph)) {
    if (model) {
      const relations = model.constructor.getRelations()
      for (const key of Object.keys(model)) {
        const relation = relations[key]
        if (relation) {
          const child = expr[key]
          if (child) {
            // Allowed relation, keep filtering recursively:
            filterGraph(
              relation.relatedModelClass,
              model[key],
              child
            )
          } else {
            // Disallowed relation, delete:
            delete model[key]
          }
        }
      }
    }
  }
  return modelGraph
}

export async function populateGraph(
  rootModelClass: ModelClass,
  graph: ModelGraph,
  expr: string | PlainObject,
  trx?: objection.TransactionOrKnex
) {
  // TODO: Optimize the scenario where an item that isn't a leaf is a
  // reference and has multiple sub-paths to be populated. We may need to
  // move away from graph path handling and directly process the expression
  // tree, composing paths to the current place on the fly, and process data
  // with addToGroup(). Then use the sub-tree as graph expression when
  // encountering references (needs toString() for caching also?)
  // TODO: Better idea: First cache groups by the path up to their location in
  // the graph, and collect modify + graph expressions there for references
  // that are not leaves. Then use the resulting nodes to create new groups by
  // model name / modify / graph expressions.
  expr = QueryBuilder.parseRelationExpression(expr)
  graph = ensureModelGraph(rootModelClass, graph, { skipValidation: true })
  // Convert the relation expression to an array of paths, that themselves
  // contain path entries with relation names and modify settings.

  const grouped: Record<
    string,
    {
      modelClass: ModelClass
      modify: string[] | null | undefined
      relation: string | undefined
      expr: string | undefined
      targets: { item: Model; isReference: boolean }[]
      ids: Id[]
      modelsById: Record<string, Model>
    }
  > = {}
  const addToGroup = (
    item: Model,
    modelClass: ModelClass,
    isReference: boolean,
    modify: string[] | null | undefined,
    relation?: string,
    expr?: string
  ) => {
    const id = item.$id()
    if (id != null) {
      // Group models by model-name + modify + expr, for faster loading:
      const key = `${modelClass.name}_${modify}_${expr || ''}`
      const group = (
        grouped[key] ||
        (grouped[key] = {
          modelClass,
          modify,
          relation,
          expr,
          targets: [],
          ids: [],
          modelsById: {}
        })
      )
      group.targets.push({ item, isReference })
      // Collect ids to be loaded for the targets.
      group.ids.push(id)
    }
  }

  for (const path of collectExpressionPaths(expr)) {
    let modelClass = rootModelClass
    const modelClasses: ModelClass[] = []
    let lastModify: string[] | undefined
    for (const entry of path) {
      modelClasses.push(modelClass)
      modelClass = modelClass.getRelation(entry.relation).relatedModelClass
      lastModify = entry.modify
    }
    for (const model of asArray(graph)) {
      if (model) {
        // The graph's items are models, or data of any shape:
        let items: any[] = asArray(model)
        // Collect all graph items described by the current relation path in
        // one loop:
        for (let i = 0, l = path.length; i < l; i++) {
          if (items.length === 0) break
          const { relation } = path[i]
          const modelClass = modelClasses[i]
          items = items.reduce<any[]>((items, item) => {
            item = ensureModel(modelClass, item, { skipValidation: true })
            let add = false
            const isReference = modelClass.isReference(item)
            if (isReference) {
              // Detected a reference item that isn't a leaf: We need to
              // eager-load the rest of the path, and respect modify settings.
              add = true
            } else {
              const value = item[relation]
              // Add the models of this relation to items, so they can be
              // filtered further in the next iteration of this loop.
              if (value != null) {
                items.push(...asArray(value))
              } else if (value === undefined) {
                // If the full relation is missing try eager-loading it.
                // NOTE: Values of `null` are respected here, not loaded again.
                add = true
              }
            }
            if (add) {
              // `path[i].modify` is the current relation's modify expression,
              // get the parent one for `modelClass`:
              const modify = i > 0 ? path[i - 1].modify : null
              const expr = expressionPathToString(path, i)
              addToGroup(item, modelClass, isReference, modify, relation, expr)
            }
            return items
          }, [])
        }
        // Add all encountered leaf-references to groups to be loaded.
        for (const item of items) {
          // Only load leafs that are references.
          if (modelClass.isReference(item)) {
            addToGroup(item, modelClass, true, lastModify)
          }
        }
      }
    }
  }

  const groups = Object.values(grouped).filter(({ ids }) => ids.length > 0)
  if (groups.length > 0) {
    // Load all found models by ids asynchronously, within provided transaction.
    // NOTE: Using the same transaction means that all involved tables need to
    // be in the same database.
    await mapConcurrently(
      groups,
      async ({ modelClass, modify, expr, ids, modelsById }) => {
        const query = modelClass.query(trx).findByIds(ids).modify(modify!)
        if (expr) {
          // TODO: Make algorithm configurable through options.
          query.withGraph(expr)
        }
        const models = await query
        // Fill the group.modelsById lookup:
        for (const model of models) {
          modelsById[model.$id()] = model
        }
      }
    )

    // Finally populate the targets with the loaded models.
    for (const { targets, modelsById, relation } of groups) {
      for (const { item, isReference } of targets) {
        const model = modelsById[item.$id()]
        if (model) {
          if (isReference) {
            // Copy over the full item.
            Object.assign(item, model)
          } else {
            // Just copy the eager-loaded relation.
            // Only references are grouped without a relation:
            item[relation!] = model[relation!]
          }
        }
      }
    }
  }

  return graph
}
