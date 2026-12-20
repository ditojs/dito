import {
  isAuthorized,
  type Actions,
  type Authorize,
  type ControllerDefinition,
  type Middleware,
  type RequestContext
} from '@ditojs/server'
import {
  createRequestContext,
  extendContext,
  resolveController,
  type ResolvedAction
} from '@ditojs/server/internal'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { pick } from '@ditojs/utils'
import { createModelController } from './createModelController.ts'
import type {
  ModelControllerDefinition,
  RelationDefinition,
  RelationVariables
} from './defineModelController.ts'
import { getRecordId, resolveRecordId } from './getRecordId.ts'
import { getListOptions, type RecordOptions } from './lists.ts'
import {
  applyShape,
  getCheckShape,
  mergeShapes,
  resolveFind
} from './shapes.ts'

// What sets the controller of a relation apart from others of its model.
export interface RelationOptions {
  middleware: Middleware<RelationVariables<{}>>
  createQuery: (context: RequestContext) => QueryBuilder<Model>
  // Links an existing record. Relations that own their records create and
  // delete them instead of linking and unlinking them.
  relate?: (query: QueryBuilder<Model>, data: any) => Promise<Model>
}

export function createRelationController(
  parentDefinition: ModelControllerDefinition<any>,
  parentController: ControllerDefinition<any>,
  name: string,
  definition: RelationDefinition<any>
): ControllerDefinition<any> {
  const { model, path, find, graph, delta, transacted } = parentDefinition
  if (!model.isInitialized) {
    throw new Error(
      `Unable to define the relations of '${path}' before the setup of the app.`
    )
  }
  // Objection types the relations, with its own model classes:
  const relation: any = model.getRelations()[name]
  if (!relation) {
    throw new Error(`Unknown relation: '${name}' in '${path}'.`)
  }
  if (relation.isOneToOne()) {
    throw new Error(
      `Unsupported relation: '${name}' in '${path}' holds a single record.`
    )
  }
  const relatedModel: typeof Model = relation.relatedModelClass
  const { owner }: Record<string, any> = model.definition.relations[name]

  // Resolve the parent with both actions, so that those that it doesn't route
  // have the settings of its layers:
  const parentActions = resolveController({
    ...parentController,
    actions: {
      'get :id': () => {},
      'patch :id': () => {},
      ...parentController.actions
    }
  })
  const getParentAuthorize = (key: string) =>
    parentActions.find(action => action.key === key)!.authorize

  const parentGet = getParentAuthorize('get :id')
  const parentPatch = getParentAuthorize('patch :id')
  if (parentGet === undefined) {
    throw new Error(
      `Unable to authorize the relation '${name}' in '${path}' without ` +
      "`authorize` of its 'get :id'."
    )
  }

  // The authorization comes first in each request and resolves the parent's
  // id, see `createAuthorize()`:
  const parentIds = new WeakMap<Request, any>()

  // Relations are part of their parent, which its controller has to find:
  const setupParent: Middleware<RelationVariables<{}>> = async (c, next) => {
    const parentId = parentIds.get(c.req.raw)
    c.set('parentId', parentId)
    const context = createRequestContext(c, {
      params: { ...c.req.param(), id: c.req.param('parentId')! }
    })
    await applyShape(
      model.query(c.var.database),
      getCheckShape(model, resolveFind(model, find, context))
    )
      .findById(parentId)
      .throwIfNotFound()
    await next()
  }

  const controller = createModelController(
    {
      graph,
      delta,
      transacted,
      ...definition,
      model: relatedModel,
      path: `:parentId/${name}`
    },
    {
      middleware: setupParent,
      // Shapes name the table of the related model, not the alias of
      // `relatedQuery()`:
      createQuery: ({ database, req }) =>
        model
          .relatedQuery(name, database)
          .for(parentIds.get(req.raw))
          .alias(relatedModel.tableName),
      relate: owner
        ? undefined
        : async (query, data) => {
            const [idProperty] = relatedModel.getIdPropertyArray()
            const id = getRecordId(relatedModel, data[idProperty])
            // Join tables can have extra columns, such as an order:
            const extras = relation.joinTableExtras.map(
              ({ aliasProp }: { aliasProp: string }) => aliasProp
            )
            // Objection can't fetch what `relate()` links:
            const fetchQuery = query.clone()
            await query.relate({
              ...relatedModel.getReference(id),
              ...pick(data, extras)
            })
            return fetchQuery.findById(id).throwIfNotFound()
          }
    }
  )

  // Reading relations needs the authorization of the parent's `get :id`, and
  // changing them also the one of its `patch :id`, unless the relation has its
  // own. The parent's functions read its id as `params.id`. Authorization
  // comes first in each request, so resolve the parent's id here, as the
  // parent does for its own actions:
  const createAuthorize = ({
    verb,
    authorize
  }: ResolvedAction): Authorize | undefined =>
    verb === 'get' || (authorize ?? parentPatch) !== undefined
      ? async context => {
          const { params } = context
          const parentId = await resolveRecordId(
            parentDefinition,
            context,
            params.parentId!
          )
          parentIds.set(context.req.raw, parentId)
          const parentContext: RequestContext = extendContext(context, {
            params: { ...params, id: params.parentId },
            // The functions of actions that the parent doesn't route have no
            // wrapper that provides these:
            model,
            id: parentId,
            fetchRecord: (options?: RecordOptions) =>
              applyShape(
                model.query(context.database),
                mergeShapes(
                  resolveFind(model, find, parentContext),
                  resolveFind(
                    model,
                    getListOptions(options).find,
                    parentContext
                  )
                )
              )
                .findById(parentId)
                .throwIfNotFound()
          })
          return (
            (await isAuthorized(parentContext, parentGet)) && (
              authorize !== undefined
                ? isAuthorized(extendContext(context, { parentId }), authorize)
                : verb === 'get' || isAuthorized(parentContext, parentPatch!)
            )
          )
        }
      : undefined

  const actions: Actions<any> = Object.fromEntries(
    resolveController(controller).map(action => [
      action.key,
      { authorize: createAuthorize(action) }
    ])
  )
  return { path: controller.path, mixins: [controller], actions }
}
