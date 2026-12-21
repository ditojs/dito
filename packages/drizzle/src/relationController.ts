import { and, eq, getColumns } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { pick } from '@ditojs/utils'
import {
  HttpError,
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
import {
  createModelController,
  resolveRecordId,
  type ModelControllerDefinition,
  type RelationDefinition,
  type ParentVariables,
  type RelationOptions
} from './controller.ts'
import { findById, findKeysById, type RecordScope } from './loader.ts'
import { createNotFoundError } from './model.ts'
import { patchRecord } from './save.ts'
import { buildWhere, mergeShapes, resolveFind } from './shapes.ts'
import type { AnyModel, Find, ModelRelation, Row, Where } from './types.ts'

export function createRelationController(
  parentDefinition: ModelControllerDefinition<any>,
  parentController: ControllerDefinition<any>,
  name: string,
  definition: RelationDefinition<any>
): ControllerDefinition<any> {
  const {
    model: parentModel,
    path,
    find: parentFind,
    graph,
    delta,
    transacted
  } = parentDefinition

  if (!parentModel.adapter) {
    throw new Error(
      `Unable to define the relations of '${path}' before it is registered ` +
      'with an adapter.'
    )
  }
  const relation = Object.hasOwn(parentModel.relations, name)
    ? parentModel.relations[name]
    : undefined
  if (!relation) {
    throw new Error(`Unknown relation: '${name}' in '${path}'.`)
  }
  if (!relation.many) {
    throw new Error(
      `Unsupported relation: '${name}' in '${path}' holds a single record.`
    )
  }

  const relatedModel = relation.model

  // Resolve the parent with both actions so those it doesn't route still have
  // the `authorize` settings of its layers (matching v8):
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

  // The authorization runs before the middleware and resolves the id of the
  // parent, see `createAuthorize()`:
  const parentIds = new WeakMap<Request, any>()
  // Resolved parent key cached per request so both `authorize` (`fetchRecord`)
  // and `setupParent` share one parent existence check:
  const parentKeys = new WeakMap<Request, Promise<unknown>>()

  const resolveParentKey = (context: RequestContext): Promise<unknown> => {
    const request = context.req.raw
    if (!parentKeys.has(request)) {
      const parentId = parentIds.get(request)
      const parentContext = extendContext(context, {
        params: { ...context.params, id: context.params.parentId! }
      })
      parentKeys.set(
        request,
        findKeysById(
          context.database,
          parentModel,
          parentId,
          [relation.from],
          resolveFind(parentModel, parentFind, parentContext),
          undefined,
          parentContext
        ).then(parent => {
          // Records are related by the key, and none are by a missing one:
          if (parent?.[relation.from] == null) {
            throw createNotFoundError(parentModel, parentId)
          }
          return parent[relation.from]
        })
      )
    }
    return parentKeys.get(request)!
  }

  // Relations belong to their parent, which the parent controller must find.
  // The records are related by its `relation.from`, which is not always its id:
  const setupParent: Middleware<ParentVariables> = async (c, next) => {
    const parentId = parentIds.get(c.req.raw)
    c.set('parentId', parentId)
    c.set('parentKey', await resolveParentKey(createRequestContext(c)))
    await next()
  }

  const relationOptions: RelationOptions = relation.through
    ? createLinksOptions(setupParent, resolveParentKey, relation)
    : relation.owned
      ? createOwnedOptions(setupParent, resolveParentKey, relation)
      : createKeyOptions(setupParent, resolveParentKey, relation)

  const controller = createModelController(
    {
      graph,
      delta,
      transacted,
      ...definition,
      model: relatedModel,
      path: `:parentId/${name}`
    },
    relationOptions
  )

  // Reading relations requires the parent's `get :id` authorization; writing
  // also requires its `patch :id` authorization unless the relation defines
  // its own. Authorization runs first, so resolve `parentId` here:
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
            params: { ...params, id: params.parentId! },
            // The functions of actions that the parent doesn't route have no
            // wrapper that provides these:
            model: parentModel,
            id: parentId,
            fetchRecord: async (extra?: Find) => {
              const shape = mergeShapes(
                resolveFind(parentModel, parentFind, parentContext),
                resolveFind(parentModel, extra, parentContext)
              )
              const row = await findById(
                context.database,
                parentModel,
                parentId,
                shape,
                parentContext
              )
              if (!row) throw createNotFoundError(parentModel, parentId)
              return row
            }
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

  return {
    path: controller.path,
    mixins: [controller],
    actions
  }
}

const getParentKey = (context: RequestContext) =>
  (context as RequestContext<any, any, ParentVariables>).parentKey

type ResolveParentKey = (context: RequestContext) => Promise<unknown>

function createOwnedOptions(
  middleware: Middleware<ParentVariables>,
  resolveParentKey: ResolveParentKey,
  relation: ModelRelation
): RelationOptions {
  return {
    middleware,
    getScope: context => getKeyScope(context, resolveParentKey, relation),
    getValues: context => ({ [relation.to]: getParentKey(context) })
  }
}

// Relates the existing records that the parent does not own by their key,
// which the related records hold, and unrelates them by clearing it.
function createKeyOptions(
  middleware: Middleware<ParentVariables>,
  resolveParentKey: ResolveParentKey,
  relation: ModelRelation
): RelationOptions {
  const { model: targetModel, to } = relation
  return {
    middleware,

    getScope: context => getKeyScope(context, resolveParentKey, relation),

    async relate(context, data) {
      const { id } = await findRelated(
        context,
        targetModel,
        [],
        data,
        relation.where
      )
      await patchRecord(
        targetModel.adapter,
        context.database,
        targetModel,
        id,
        { [to]: getParentKey(context) },
        { fromClient: false }
      )
      return id
    },

    async unrelate(context, id) {
      const scope = await getKeyScope(context, resolveParentKey, relation)
      const existing = await findKeysById(
        context.database,
        targetModel,
        id,
        [],
        undefined,
        scope,
        context
      )
      if (!existing) return 0
      await patchRecord(
        targetModel.adapter,
        context.database,
        targetModel,
        id,
        { [to]: null },
        { fromClient: false }
      )
      return 1
    }
  }
}

function createLinksOptions(
  middleware: Middleware<ParentVariables>,
  resolveParentKey: ResolveParentKey,
  relation: ModelRelation
): RelationOptions {
  const { model: targetModel, to, through } = relation
  const { table, from, to: linkTo, extras } = through!
  const linkCols = getColumns(table) as Record<string, PgColumn>
  const fromCol = linkCols[from]
  const toCol = linkCols[linkTo]
  const extraColumns = Object.fromEntries(
    extras.map(key => [key, linkCols[key]])
  )
  const targetKeyCol = targetModel.getColumn(to)

  return {
    middleware,

    getScope: async context => ({
      condition: and(
        eq(fromCol, await resolveParentKey(context)),
        buildWhere(targetModel, relation.where)
      )!,
      join: {
        table,
        on: eq(toCol, targetKeyCol),
        columns: extraColumns
      }
    }),

    async relate(context, data: Row) {
      const { id, row } = await findRelated(
        context,
        targetModel,
        [to],
        data,
        relation.where
      )
      await context.database.insert(table).values({
        [from]: getParentKey(context),
        [linkTo]: row[to],
        ...pick(data, extras)
      })
      return id
    },

    async unrelate(context, id) {
      const target = await findKeysById(
        context.database,
        targetModel,
        id,
        [to],
        relation.where ? { where: relation.where } : undefined,
        undefined,
        context
      )
      if (!target) return 0
      const deleted = await context.database
        .delete(table)
        .where(
          and(eq(fromCol, getParentKey(context)), eq(toCol, target[to]))
        )
        .returning({ id: toCol })
      return deleted.length
    }
  }
}

// The records of the parent, which hold its key:
async function getKeyScope(
  context: RequestContext,
  resolveParentKey: ResolveParentKey,
  relation: ModelRelation
): Promise<RecordScope> {
  return {
    condition: and(
      eq(
        relation.model.getColumn(relation.to),
        await resolveParentKey(context)
      ),
      buildWhere(relation.model, relation.where)
    )!
  }
}

// Finds the record that the body of a request relates by its id, with its
// `keys`:
async function findRelated(
  context: RequestContext,
  model: AnyModel,
  keys: string[],
  data: Row,
  where?: Where
) {
  const rawId = data[model.idColumn]
  if (rawId == null) {
    throw new HttpError(
      400,
      `Missing '${model.idColumn}' to relate '${model.name}'.`
    )
  }
  const id = await resolveRecordId({ model }, context, String(rawId))
  const row = await findKeysById(
    context.database,
    model,
    id,
    keys,
    where ? { where } : undefined,
    undefined,
    context
  )
  if (!row) throw createNotFoundError(model, id)
  return { id, row }
}
