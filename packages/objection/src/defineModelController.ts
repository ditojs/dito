import type { ControllerDefinition } from '@ditojs/server'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { createModelController } from './createModelController.ts'
import { createRelationController } from './createRelationController.ts'
import type { UploadDefinition } from './defineUploads.ts'
import type { Filter } from './filters.ts'
import type { ListOptions, RecordOptions } from './lists.ts'
import type { Find } from './shapes.ts'

declare module '@ditojs/server' {
  interface ActionSettings {
    // In model controllers: whether `patch :id` takes only the changes of
    // forms, if the model has a version.
    delta?: boolean
  }
}

type ModelUploadSettings = Pick<
  UploadDefinition,
  'maxSize' | 'maxFiles' | 'authorize'
>

// The variables of the context in model controllers: in their actions and
// their functions of `authorize` and `resolveId`, and as `c.var` in their
// middleware.
export interface ModelVariables {
  // The model of the controller.
  model: typeof Model
  // In actions: a new query on each call, with the `find` of the controller,
  // in the transaction of the action and, in relations, for the records of
  // the parent. It leaves out the parameters of the request, which
  // `fetchRecords()` applies.
  createQuery: () => QueryBuilder<any>
  // In actions: loads the list that the request asks for with `filter`,
  // `order` and `range`, through the `find` of the controller and the given
  // one. Lists with a `range` respond with `{ results, total }`, and lists of
  // more than `maxRows` rows with 400.
  fetchRecords: (options?: ListOptions) => Promise<any>
  // In record actions: the id of the path, converted to the type of the
  // model's id. Invalid ids respond with 400. `resolveId` can resolve aliases
  // such as `self`.
  id: any
  // In record actions: loads the record through the `find` of the controller
  // and the given one, or responds with 404. Each call reads it again, so that
  // actions can respond with what they changed.
  fetchRecord: (options?: RecordOptions) => Promise<any>
}

// In relations, also the id of the parent, converted to the type of its
// model's id:
export type RelationVariables<Variables = ModelVariables> = Variables & {
  parentId: any
}

export interface ModelControllerDefinition<Variables = ModelVariables>
  extends ControllerDefinition<Variables> {
  model: typeof Model
  // Changes the queries of all actions, such as to only find the records of
  // the user, or to load their relations. Record actions respond with 404 for
  // records that it leaves out.
  find?: Find
  // The filters that requests may use with the `filter` parameter, by name.
  filters?: Record<string, Filter>
  // The most rows that a list answers, 1000 by default. Longer lists need a
  // `range` within it, and `Infinity` lifts the limit.
  maxRows?: number
  // Writes also save the related records in the body.
  graph?: boolean
  // Routes the related records of each record, such as
  // `orders/:parentId/lines/:id`, by the names of to-many relations. Relations
  // use the `graph`, `delta` and `transacted` of the controller unless they
  // have their own.
  relations?: Record<string, RelationDefinition<Variables>>
  // Routes upload actions for the model's `assets`: `true` for all of them, or
  // an object keyed by the model's `assets` keys (data paths, wildcards
  // included, as there) with `true` or overrides of `maxSize`, `maxFiles` and
  // `authorize`.
  uploads?: boolean | Record<string, boolean | ModelUploadSettings>
}

export interface RelationDefinition<Variables = ModelVariables> extends Omit<
  ModelControllerDefinition<RelationVariables<Variables>>,
  'model' | 'path' | 'relations' | 'uploads'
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
