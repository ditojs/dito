import {
  isAuthorized,
  type Actions,
  type Authorize,
  type ControllerDefinition,
  type HandlerContext,
  type Middleware
} from '@ditojs/server'
import { resolveController, type ResolvedAction } from '@ditojs/server/internal'
import type { Model } from './models/index.ts'
import type { QueryBuilder } from './query/index.ts'
import { asArray, pick } from '@ditojs/utils'
import { createModelController } from './createModelController.ts'
import type {
  ModelControllerDefinition,
  RelationDefinition
} from './defineModelController.ts'
import { getRecordId, resolveRecordId } from './getRecordId.ts'

// What sets the controller of a relation apart from others of its model.
export interface RelationOptions {
  middleware: Middleware
  createQuery: (
    context: Pick<HandlerContext, 'em' | 'c'>
  ) => QueryBuilder<Model>
  // Links an existing record. Relations that own their records create and
  // delete them instead of linking and unlinking them.
  relate?: (query: QueryBuilder<Model>, body: any) => Promise<Model>
}

export function createRelationController(
  parentDefinition: ModelControllerDefinition,
  parentController: ControllerDefinition,
  name: string,
  definition: RelationDefinition
): ControllerDefinition {
  const {
    model,
    path,
    scope,
    graph,
    delta,
    transacted
  } = parentDefinition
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
  const getParentAction = (key: string) =>
    parentActions.find(action => action.key === key)!

  const parentGet = getParentAction('get :id').authorize
  const parentPatch = getParentAction('patch :id').authorize
  if (parentGet === undefined) {
    throw new Error(
      `Unable to authorize the relation '${name}' in '${path}' without ` +
      "`authorize` of its 'get :id'."
    )
  }

  // Relations are part of their parent, which its `get :id` has to find, and
  // for changes also its `patch :id`:
  const setupParent: Middleware = async (c, next) => {
    const keys = c.var.action.startsWith('get')
      ? ['get :id']
      : ['get :id', 'patch :id']
    for (const key of keys) {
      const { getSetting } = getParentAction(key)
      const query = model.query(c.var.em)
      getSetting('modify')?.(query, {
        ...c.var,
        params: { ...c.req.param(), id: c.req.param('parentId')! },
        c
      })
      await query
        .withScope(...asArray(getSetting('scope')))
        .findById(c.var.parentId)
        .throwIfNotFound()
    }
    await next()
  }

  const controller = createModelController(
    {
      graph,
      delta,
      transacted,
      // Only graph scopes are meant for relations:
      scope: asArray(scope).filter(scope => scope.startsWith('^')),
      ...definition,
      model: relatedModel,
      path: `:parentId/${model.app.normalizePath(name)}`
    },
    {
      middleware: setupParent,
      // The scopes of the related model expect its table without the alias of
      // `relatedQuery()`:
      createQuery: ({ em, c }) =>
        model
          .relatedQuery(name, em)
          .for(c.var.parentId)
          .alias(relatedModel.tableName),
      relate: owner
        ? undefined
        : async (query, body) => {
            const id = getRecordId(relatedModel, body.id)
            // Join tables can have extra columns, such as an order:
            const extras = relation.joinTableExtras.map(
              ({ aliasProp }: { aliasProp: string }) => aliasProp
            )
            // Objection can't fetch what `relate()` links:
            const fetchQuery = query.clone()
            await query.relate({
              ...relatedModel.getReference(id),
              ...pick(body, extras)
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
          const { params, c } = context
          const parentId = await resolveRecordId(
            parentDefinition,
            context,
            params.parentId!
          )
          c.set('parentId', parentId)
          const parentContext = {
            ...context,
            params: { ...params, id: params.parentId }
          }
          return (
            (await isAuthorized(parentContext, parentGet)) && (
              authorize !== undefined
                ? isAuthorized({ ...context, parentId }, authorize)
                : verb === 'get' || isAuthorized(parentContext, parentPatch!)
            )
          )
        }
      : undefined

  const actions: Actions = Object.fromEntries(
    resolveController(controller).map(action => [
      action.key,
      { authorize: createAuthorize(action) }
    ])
  )
  return { path: controller.path, mixins: [controller], actions }
}
