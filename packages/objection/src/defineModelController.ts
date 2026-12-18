import type { ControllerDefinition, RequestContext } from '@ditojs/server'
import type { Model } from './models/index.ts'
import type {
  QueryBuilder,
  QueryParameterOptionKey
} from './query/index.ts'
import { createModelController } from './createModelController.ts'
import { createRelationController } from './createRelationController.ts'
import type { Filter } from './filters.ts'

declare module '@ditojs/server' {
  interface ActionSettings {
    // In model controllers: the scopes of the queries of the default handlers,
    // of `createQuery()` and of `fetchRecord()`.
    scope?: string | string[]
    // In model controllers: whether `patch :id` takes only the changes of
    // forms, if the model has a version.
    delta?: boolean
    // In model controllers: changes the queries of the default handlers, of
    // `createQuery()` and of `fetchRecord()`, such as to only find the records
    // of the user. Record
    // actions respond with 404 for records that it leaves out.
    modify?: (query: QueryBuilder<any>, context: RequestContext) => void
  }

  interface DitoVariables {
    // In the actions of model controllers: a new query on each call, with the
    // `scope` and `modify` of the action, in its transaction and, in
    // relations, for the records of the parent. It leaves out the parameters
    // of the request, which the default handlers apply.
    createQuery: () => QueryBuilder<any>
    // In the record actions of model controllers: the id of the path, converted
    // to the type of the model's id. Invalid ids respond with 400. `resolveId`
    // can resolve aliases such as `self`.
    id: any
    // In the record actions of model controllers: loads the record through the
    // scopes of the action, or responds with 404. Each call reads it again, so
    // that actions can respond with what they changed.
    fetchRecord: () => Promise<any>
    // In the actions of relations: the id of the parent, converted to the type
    // of its model's id.
    parentId: any
  }
}

type QueryParameter = QueryParameterOptionKey | 'filter'

export interface ModelControllerDefinition extends ControllerDefinition {
  model: typeof Model
  // The scopes that requests may use next to those of `scope`: none by
  // default, as scopes are written for the code of the server.
  allowScope?: boolean | string | string[]
  // The filters that requests may use with the `filter` parameter, by name.
  filters?: Record<string, Filter>
  // The query parameters that requests may use: all by default.
  allowParam?: QueryParameter | QueryParameter[]
  // The most rows that `get` lists, 1000 by default. Longer lists need a
  // `range` or `limit` within it, and `Infinity` lifts the limit.
  maxRows?: number
  // Writes also save the related records in the body.
  graph?: boolean
  // Resolves the id of a record action before it is validated, for aliases
  // such as `self`. It gets the id as sent.
  resolveId?: (context: RequestContext & { id: string }) => unknown
  // Routes the related records of each record, such as
  // `orders/:parentId/lines/:id`, by the names of to-many relations. Relations
  // use the `graph`, `delta`, `transacted` and graph scopes of the controller
  // unless they have their own.
  relations?: Record<string, RelationDefinition>
}

export interface RelationDefinition extends Omit<
  ModelControllerDefinition,
  'model' | 'path' | 'relations'
> {}

export function defineModelController(
  definition: ModelControllerDefinition
): ControllerDefinition {
  const { controllers = [], relations = {} } = definition
  const controller = createModelController(definition)
  return {
    ...controller,
    controllers: [
      ...controllers,
      ...Object.entries(relations).map(([name, relation]) =>
        createRelationController(definition, controller, name, relation)
      )
    ]
  }
}
