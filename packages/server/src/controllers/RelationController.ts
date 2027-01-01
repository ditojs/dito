import { isAuthorized } from '../api.ts'
import { resolveController, type ResolvedAction } from '../compose.ts'
import { createRequestContext, extendContext } from '../context.ts'
import type {
  Actions,
  Authorize,
  ControllerDefinition,
  Middleware,
  MiddlewareContext,
  RequestContext
} from '../types.ts'
import type { RecordOptions } from './lists.ts'
import type { BaseShape, FindShape } from './shapes.ts'
import type {
  BaseModelControllerDefinition,
  ControllerModel,
  ModelController
} from './ModelController.ts'

// Base class for ORM relation controllers (`ObjectionRelationController`,
// `DrizzleRelationController`). Composes its child `ModelController` via
// `_createModelController()` to avoid duplicating ORM query hooks.
export abstract class RelationController<
  Model extends ControllerModel<Shape>,
  Id,
  Shape extends BaseShape,
  Condition,
  RelationDef = Record<string, unknown>
> {
  parent: ModelController<Model, Id, Shape, Condition, RelationDef>
  parentController: ControllerDefinition<any>
  name: string
  definition: RelationDef
  // The authorization comes first in each request and resolves the parent's id:
  protected _parentIds = new WeakMap<Request, Id>()
  middleware: Middleware<any>

  constructor(
    parent: ModelController<Model, Id, Shape, Condition, RelationDef>,
    parentController: ControllerDefinition<any>,
    name: string,
    definition: RelationDef
  ) {
    this.parent = parent
    this.parentController = parentController
    this.name = name
    this.definition = definition
    this.middleware = async (c, next) => {
      const parentId = this._parentIds.get(c.req.raw)!
      c.set('parentId', parentId)
      const parentContext = createRequestContext(c, {
        params: { ...c.req.param(), id: c.req.param('parentId')! }
      })
      await this._setupParent(c, parentContext, parentId)
      await next()
    }
  }

  define(): ControllerDefinition<any> {
    this._validateRelation()
    const { path, graph, delta, transacted } = this.parent.definition

    // Resolve the parent with both actions, so that those that it doesn't route
    // have the settings of its layers:
    const parentActions = resolveController({
      ...this.parentController,
      actions: {
        'get :id': () => {},
        'patch :id': () => {},
        ...this.parentController.actions
      }
    })
    const getParentAuthorize = (key: string) =>
      parentActions.find(action => action.key === key)!.authorize

    const parentGet = getParentAuthorize('get :id')
    const parentPatch = getParentAuthorize('patch :id')
    if (parentGet === undefined) {
      throw new Error(
        `Unable to authorize the relation '${this.name}' in '${path}' ` +
        "without `authorize` of its 'get :id'."
      )
    }

    const child = this._createModelController({
      // The names in `graph.related` are paths from the parent's model:
      graph: !!graph,
      delta,
      transacted,
      ...this.definition,
      model: this._getRelatedModel(),
      path: `:parentId/${this.name}`
    }).define()

    // Reading relations needs the authorization of the parent's `get :id`, and
    // changing them also the one of its `patch :id`, unless the relation has
    // its own. The parent's functions read its id as `params.id`.
    const createAuthorize = ({
      verb,
      authorize
    }: ResolvedAction): Authorize | undefined =>
      verb === 'get' || (authorize ?? parentPatch) !== undefined
        ? async context => {
            const { params } = context
            const parentId = await this.parent.resolveId(
              context,
              params.parentId!
            )
            this._parentIds.set(context.req.raw, parentId)
            const parentContext: RequestContext = extendContext(context, {
              params: { ...params, id: params.parentId },
              // The functions of actions that the parent doesn't route have no
              // wrapper that provides these:
              model: this.parent.model,
              id: parentId,
              fetchRecord: (options?: RecordOptions<FindShape<Shape>>) =>
                this.parent.fetchRecord(parentContext, parentId, options)
            })
            return (
              (await isAuthorized(parentContext, parentGet)) && (
                authorize !== undefined
                  ? isAuthorized(
                      extendContext(context, { parentId }),
                      authorize
                    )
                  : verb === 'get' || isAuthorized(parentContext, parentPatch!)
              )
            )
          }
        : undefined

    const actions: Actions<any> = Object.fromEntries(
      resolveController(child).map(action => [
        action.key,
        { authorize: createAuthorize(action) }
      ])
    )
    return { path: child.path, mixins: [child], actions }
  }

  getParentId(context: Pick<RequestContext, 'req'>): Id {
    return this._parentIds.get(context.req.raw)!
  }

  // Whether `post` links existing records, instead of creating them:
  abstract get canRelate(): boolean

  protected abstract _validateRelation(): void

  protected abstract _getRelatedModel(): Model

  protected abstract _setupParent(
    c: MiddlewareContext<any>,
    parentContext: RequestContext,
    parentId: Id
  ): Promise<void>

  protected abstract _createModelController(
    definition: BaseModelControllerDefinition<
      Model,
      Shape,
      Condition,
      RelationDef
    >
  ): ModelController<Model, Id, Shape, Condition, RelationDef>
}
