import { z } from 'zod'
import { isObject } from '@ditojs/utils'
import { convertSchema, getIssueMessage } from '@ditojs/schema'
import type { ModelClass, Relation } from '../models/Model.ts'
import { getMinPasswordLength } from '../users.ts'

// Inserts apply `required` and the defaults, patches only validate the given
// properties. Async `validate()` functions only run in async validation. Graphs
// validate relations too. `validate()` receives these options:
export interface ConvertOptions {
  patch?: boolean
  async?: boolean
  graph?: boolean
}

// Validate models by their properties, and by their relations in graphs. The
// model's `static validate()` sees the relations too:
export function convertModel(
  modelClass: ModelClass,
  { patch = false, async = false, graph = false }: ConvertOptions
) {
  const { jsonSchema, adapter } = modelClass
  const minPasswordLength = getMinPasswordLength(adapter, modelClass)
  const { passwordProperty } = modelClass.definition.options
  const schemaInput =
    minPasswordLength !== undefined && passwordProperty
      ? {
          ...jsonSchema,
          properties: {
            ...jsonSchema.properties,
            [passwordProperty]: {
              ...jsonSchema.properties[passwordProperty],
              minLength: minPasswordLength
            }
          }
        }
      : jsonSchema
  const validate = modelClass.validate?.bind(modelClass)
  const options = {
    patch,
    async,
    formats: adapter.config.formats,
    // Data of models in properties holds its relations, as in graphs:
    types: Object.fromEntries(
      Object.entries(adapter.models).map(([name, modelClass]) => [
        name,
        z.lazy(() => modelClass._getValidationSchema({ async, graph: true }))
      ])
    ),
    context: { app: adapter.app, adapter, options: { patch, async, graph } }
  }
  const relations = graph ? Object.values(modelClass.getRelations()) : []
  const schema = convertSchema(schemaInput, options)
  // Validate what the models hold, not what their getters compute: Zod reads
  // every property of the schema, also those of the prototype.
  return z.preprocess(
    value => (isObject(value) ? { ...value } : value),
    (
      relations.length > 0
        ? schema.and(
            z.strictObject(
              Object.fromEntries(
                relations.map(relation => [
                  relation.name,
                  convertRelation(relation, { patch, async, graph }).optional()
                ])
              )
            )
          )
        : schema

    ).pipe(convertSchema({ validate }, options))
  )
}

function convertRelation(relation: Relation, options: ConvertOptions) {
  const { name, ownerModelClass, relatedModelClass } = relation
  const { owner } = ownerModelClass.definition.relations[name]
  const isOneToOne = relation.isOneToOne()
  // Accept null in one-to-one relations and references in relations that don't
  // own their data, and validate everything else as the related model. Zod
  // has no conditional schemas, so we parse the model's schema ourselves:
  const item = z.any().transform((value, payload) => {
    if (
      value === null && isOneToOne ||
      !owner && relatedModelClass.isReference(value)
    ) {
      return value
    } else {
      const schema = relatedModelClass._getValidationSchema(options)
      const handleResult = (result: z.ZodSafeParseResult<unknown>) => {
        if (result.success) {
          return result.data
        } else {
          // `addIssue()` takes the issues as plain objects:
          for (const issue of result.error.issues) {
            payload.addIssue({ ...issue })
          }
          return z.NEVER
        }
      }
      const params = { error: getIssueMessage }
      return options.async
        ? schema.safeParseAsync(value, params).then(handleResult)
        : handleResult(schema.safeParse(value, params))
    }
  })
  return isOneToOne ? item : z.array(item)
}
