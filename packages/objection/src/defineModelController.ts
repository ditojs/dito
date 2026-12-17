import type { ControllerDefinition, RequestContext } from '@ditojs/server'
import type { Model, QueryParameterOptionKey } from '@ditojs/app'
import { createModelController } from './createModelController.ts'
import { createRelationController } from './createRelationController.ts'

declare module '@ditojs/server' {
  interface ActionSettings {
    // In model controllers: the scopes of the queries of the default handlers
    // and of `getRecord()`.
    scope?: string | string[]
    // In model controllers: whether `patch :id` takes only the changes of
    // forms, if the model has a version.
    delta?: boolean
  }

  interface DitoVariables {
    // In the record actions of model controllers: the id of the path, converted
    // to the type of the model's id. Invalid ids respond with 400. `resolveId`
    // can resolve aliases such as `self`.
    id: any
    // In the record actions of model controllers: loads the record through the
    // scopes of the action, or responds with 404. Each call reads it again, so
    // that actions can respond with what they changed.
    getRecord: () => Promise<any>
    // In the actions of relations: the id of the parent, converted to the type
    // of its model's id.
    parentId: any
  }
}

export interface ModelControllerDefinition extends ControllerDefinition {
  model: typeof Model
  // What the query parameters of requests may use, by default everything.
  allowScope?: boolean | string | string[]
  allowFilter?: boolean | string | string[]
  allowParam?: QueryParameterOptionKey | QueryParameterOptionKey[]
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
