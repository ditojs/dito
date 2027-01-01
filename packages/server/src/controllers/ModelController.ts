import {
  asArray,
  isFunction,
  isObject,
  isPlainObject,
  mapValues,
  pickBy
} from '@ditojs/utils'
import { isAuthorized } from '../api.ts'
import {
  getLayers,
  resolveController,
  setControllerAdapter
} from '../compose.ts'
import { createRequestContext, extendContext } from '../context.ts'
import {
  HttpError,
  bodyValidation,
  createValidationError
} from '../errors.ts'
import type {
  ActionSettings,
  Actions,
  ApiAdapter,
  Authorize,
  ControllerDefinition,
  Handler,
  HandlerContext,
  Middleware,
  MiddlewareContext,
  MixinDefinition,
  RequestContext
} from '../types.ts'
import {
  checkDelta,
  deltaProp,
  recordGraphHeader,
  type RelationGraph
} from './delta.ts'
import { parseFilters, type Filter, type ParsedFilter } from './filters.ts'
import {
  checkGraph,
  checkRelatedPaths,
  getRelatedPaths,
  type GraphRelation,
  type GraphSetting
} from './graph.ts'
import {
  getListOptions,
  parseListParams,
  type ListOptions,
  type OrderEntry,
  type RecordOptions
} from './lists.ts'
import {
  hasFilter,
  mergeShapes,
  resolveFind,
  type BaseShape,
  type FindShape
} from './shapes.ts'
import { checkUserChanges, type UserChangesConfig } from './userChanges.ts'
import {
  checkVersion,
  formatVersion,
  getCheckedVersion,
  getNextVersion,
  getRecordVersion,
  versionHeader,
  type Version,
  type VersionInfo
} from './version.ts'
import type { RelationController } from './RelationController.ts'

export const recordVersionKey = 'get :id/record-version'

export interface ModelUploadSettings {
  maxSize?: number | string
  extensions?: string | string[]
  maxFiles?: number
  authorize?: Authorize<any>
}

export interface ControllerModel<
  Shape extends BaseShape = BaseShape,
  Adapter extends ApiAdapter = any
> {
  name: string
  tableName?: string
  adapter?: Adapter
  shapes?: Record<string, Shape | (() => Shape)>
  versionProperty?: string | null
}

export interface BaseModelControllerDefinition<
  Model,
  Shape extends BaseShape,
  Condition,
  RelationDef = Record<string, unknown>
> extends Omit<ControllerDefinition<any>, 'resolveId'> {
  resolveId?: (context: any) => unknown
  model: Model
  find?: FindShape<Shape>
  filters?: Record<string, Filter<Condition>>
  maxRows?: number
  graph?: GraphSetting
  delta?: boolean
  uploads?: boolean | Record<string, boolean | ModelUploadSettings>
  relations?: Record<string, RelationDef>
}

export interface FetchRecordsOptions<Shape extends BaseShape, Condition> {
  shape: Shape
  filters: ParsedFilter<Condition>[]
  orderBy?: OrderEntry[]
  range?: [number, number]
  maxRows: number
}

export interface PatchRecordOptions {
  delta: boolean
  nextVersion: Record<string, number | Date | string>
  checkedVersion?: Version
}

// Cache resolved ids per request, controller definition and raw id so
// `authorize` and `setupVariables` share one `resolveId()` call:
const resolvedIds = new WeakMap<
  Request,
  Map<MixinDefinition<any>, Map<string, Promise<any>>>
>()

export function isRecordAction(key: string): boolean {
  return / :id\b/.test(key)
}

export function isRecordWrite(key: string): boolean {
  return isRecordAction(key) && !key.startsWith('get ')
}

export function checkBodyObject(
  data: unknown
): asserts data is Record<string, any> {
  if (!isPlainObject(data)) {
    throw createValidationError(
      [{ message: 'must be object', code: 'type' }],
      bodyValidation
    )
  }
}

export function resolveRecordId<Model, Id>(
  definition: MixinDefinition<any>,
  context: RequestContext,
  rawId: string,
  model: Model,
  parseId: (raw: unknown) => Id
): Promise<Id> {
  const request = context.req.raw
  let byDefinition = resolvedIds.get(request)
  if (!byDefinition) {
    byDefinition = new Map()
    resolvedIds.set(request, byDefinition)
  }
  let byRaw = byDefinition.get(definition)
  if (!byRaw) {
    byRaw = new Map()
    byDefinition.set(definition, byRaw)
  }
  if (!byRaw.has(rawId)) {
    byRaw.set(
      rawId,
      (async () => {
        const resolveId = getLayers(definition).findLast(
          layer => layer.resolveId
        )?.resolveId
        const resolved = resolveId
          ? await resolveId(extendContext(context, { id: rawId, model }))
          : rawId
        if (resolved == null) {
          throw new HttpError(context.user ? 404 : 401)
        }
        return parseId(resolved)
      })()
    )
  }
  return byRaw.get(rawId)!
}

// Base class for ORM model controllers (`ObjectionModelController`,
// `DrizzleModelController`). Subclasses override only `protected` `_`-prefixed
// query hooks.
export abstract class ModelController<
  Model extends ControllerModel<Shape, Adapter>,
  Id,
  Shape extends BaseShape,
  Condition,
  RelationDef = Record<string, unknown>,
  Adapter extends ApiAdapter = any
> {
  definition: BaseModelControllerDefinition<
    Model,
    Shape,
    Condition,
    RelationDef
  >

  model: Model

  relation?: RelationController<Model, Id, Shape, Condition, RelationDef>

  constructor(
    definition: BaseModelControllerDefinition<
      Model,
      Shape,
      Condition,
      RelationDef
    >,
    relation?: RelationController<Model, Id, Shape, Condition, RelationDef>
  ) {
    this.definition = definition
    this.model = definition.model
    this.relation = relation
  }

  get modelName(): string {
    return this.model.name || this.model.tableName || ''
  }

  define(): ControllerDefinition<any> {
    const {
      model: _model,
      find: _find,
      filters: _filters,
      maxRows: _maxRows,
      graph,
      uploads: _uploads,
      relations = {},
      controllers = [],
      ...layer
    } = this.definition
    const { path, authorize, transacted, delta } = layer
    this.#checkRelatedPaths(getRelatedPaths(graph))
    const uploadMixin = this.#createUploads()
    const layers = getLayers(layer)
    const keys = layers.flatMap(({ actions = {} }) =>
      Object.entries(actions).flatMap(([key, value]) =>
        value !== undefined ? [key] : []
      )
    )
    if (keys.includes(recordVersionKey)) {
      throw new Error(`Invalid action: '${recordVersionKey}' is reserved.`)
    }
    // Skip the redundant existence check on default `get :id` (its fetch
    // applies `find` and relation scoping itself), unless a layer adds
    // middleware or a custom `get :id` handler:
    const hasCustomGet = layers.some(({ middleware, actions }) => {
      const get = actions?.['get :id']
      return (
        !!middleware ||
        isFunction(get) || (
          isObject(get) &&
          (isFunction(get.handler) || !!get.middleware)
        )
      )
    })

    const defaultActions = pickBy(
      this.#createDefaultActions(),
      (_action, key) => keys.includes(key)
    )

    const setupVariables: Middleware<any> = async (c, next) => {
      c.set('model', this.model)
      this._setupVariables(c)
      c.set('fetchRecords', (options?: ListOptions<FindShape<Shape>>) =>
        this.fetchRecords(createRequestContext(c), options)
      )
      if (isRecordAction(c.var.action)) {
        const context = createRequestContext(c)
        const id = await this.resolveId(context, context.params.id)
        if (c.var.action !== 'get :id' || hasCustomGet) {
          await this.checkExists(context, id)
        }
        c.set('id', id)
        c.set('fetchRecord', (options?: RecordOptions<FindShape<Shape>>) =>
          this.fetchRecord(createRequestContext(c), id, options)
        )
      }
      await next()
    }

    let actions: ReturnType<typeof resolveController> = []
    const getSetting = (key: string, name: string) =>
      actions
        .find(action => action.key === key)
        ?.getSetting(name as keyof ActionSettings)

    // Wrap default actions and record writes with delta, version, user-change
    // checks and response headers:
    const createHandler =
      (key: string): Handler<Record<string, any>, any, any> =>
      async context => {
        const { id, data, req, header, next } = context
        const versionInfo = this._getVersionInfo()
        const hasVersion = !!versionInfo
        const takesDelta = hasVersion && !!getSetting('patch :id', 'delta')
        const isWrite = isRecordWrite(key)
        checkDelta(context, takesDelta && key === 'patch :id')
        if (hasVersion && isWrite && req.header(versionHeader)) {
          await checkVersion(context, () =>
            this._readVersion(context, id, { lock: true })
          )
        }
        if (isObject(data)) {
          await checkUserChanges(
            this.model,
            isWrite ? id : null,
            data,
            context.session,
            this._getUserChanges(context),
            this.definition.graph
          )
        }
        const result = await next()
        if (hasVersion && key !== 'get' && this._isRecord(result)) {
          header(
            versionHeader,
            await getRecordVersion(result, versionInfo, () =>
              this._readVersion(context, this._getRecordId(result), {
                lock: false
              })
            )
          )
          if (takesDelta) {
            // Without `graph`, forms send changed relations as whole values:
            header(
              recordGraphHeader,
              JSON.stringify(
                this.definition.graph ? this._getRelationGraph(result) : {}
              )
            )
          }
        }
        return result
      }

    const controller: ControllerDefinition<any> = {
      path,
      // The settings of `layer` only count for its own actions:
      authorize,
      transacted,
      ...(delta !== undefined && { delta }),
      mixins: [
        {
          middleware: [
            ...asArray(this.relation?.middleware),
            setupVariables
          ],
          actions: defaultActions
        },
        ...(uploadMixin ? [uploadMixin] : []),
        layer
      ],
      actions: Object.fromEntries(
        keys
          .filter(key => key in defaultActions || isRecordWrite(key))
          .map(key => [key, createHandler(key)])
      )
    }

    actions = resolveController(controller)
    const getAction = actions.find(({ key }) => key === 'get :id')

    // The functions of `authorize` run before `setupVariables`, and those of
    // record actions also for the relations of the record, so they get the
    // model and the record of their own context and action:
    const authorizations = Object.fromEntries(
      actions.flatMap(({ key, authorize }) =>
        asArray(authorize).some(isFunction)
          ? [[key, this.#createAuthorize(key, authorize!)]]
          : []
      )
    )

    const controllerActions: Actions<any> = {
      ...controller.actions,
      ...mapValues(authorizations, (authorize, key) => {
        const handler = controller.actions?.[key as keyof Actions]
        return { ...(isFunction(handler) && { handler }), authorize }
      })
    }

    // Forms check through this action whether a save would be refused. It shows
    // when records change, so it needs the authorization of `get :id`:
    const result = setControllerAdapter(
      {
        ...controller,
        actions: getAction
          ? {
              ...controllerActions,
              [recordVersionKey]: {
                authorize: (
                  authorizations['get :id'] ?? getAction.getSetting('authorize')
                ),
                handler: async (context: HandlerContext<any, any, any>) => {
                  if (!this.model.versionProperty) throw new HttpError(404)
                  const version = await this._readVersion(
                    context,
                    context.id,
                    { lock: false }
                  )
                  context.header(versionHeader, formatVersion(version))
                }
              }
            }
          : controllerActions
      },
      () => this.model.adapter
    )

    if (!this.relation) {
      const childControllers = [
        ...controllers,
        ...Object.entries(relations).map(([name, relation]) =>
          this._createRelationController(result, name, relation).define()
        )
      ]
      if (childControllers.length > 0) {
        return { ...result, controllers: childControllers }
      }
    }
    return result
  }

  resolveId(context: RequestContext, rawId: string): Promise<Id> {
    return resolveRecordId(
      this.definition,
      context,
      rawId,
      this.model,
      raw => this._parseId(raw)
    )
  }

  resolveFind(
    context: RequestContext,
    find: FindShape<Shape> | undefined = this.definition.find
  ): Shape | undefined {
    return resolveFind(this.modelName, this.model.shapes, find, context)
  }

  async checkExists(
    context: RequestContext,
    id: Id,
    { force = false }: { force?: boolean } = {}
  ) {
    const shape = this.resolveFind(context)
    if (force || this.relation || hasFilter(shape)) {
      await this._checkExists(context, id, shape)
    }
  }

  async fetchRecord(
    context: RequestContext,
    id: Id,
    options?: RecordOptions<FindShape<Shape>>
  ) {
    const shape = mergeShapes(
      this.resolveFind(context),
      this.resolveFind(context, getListOptions(options).find)
    )
    return this._fetchRecord(context, id, shape)
  }

  async fetchRecords(
    context: RequestContext,
    options?: ListOptions<FindShape<Shape>>
  ) {
    const list = getListOptions(options)
    const shape = mergeShapes(
      this.resolveFind(context),
      this.resolveFind(context, list.find)
    )
    const maxRows = list.maxRows ?? this.definition.maxRows ?? 1000
    const { filterValues, orderBy, range } = parseListParams(
      context,
      property => this._isOrderableProperty(property),
      maxRows
    )
    const filters = await parseFilters({
      context,
      filters: this.definition.filters ?? {},
      values: filterValues,
      createPropertyCondition: (name, value) =>
        this._createPropertyCondition(name, value)
    })
    return this._fetchRecords(context, {
      shape,
      filters,
      orderBy,
      range,
      maxRows
    })
  }

  #createDefaultActions(): Actions<any> {
    return {
      'get': context => this.fetchRecords(context),

      'post': async context => {
        const { data, req, status, header } = context
        checkBodyObject(data)
        // Relations that link their records don't save the data of these:
        if (!this.relation?.canRelate) {
          this.#checkGraph(data)
        }
        const { id, record } = await this._createRecord(context, data)
        const urlPath = new URL(req.url).pathname.replace(/\/$/, '')
        status(201)
        header('Location', `${urlPath}/${id}`)
        return record
      },

      'get :id': context => this.fetchRecord(context, context.id),

      'patch :id': async context => {
        const { id, data } = context
        checkBodyObject(data)
        this.#checkGraph(data)
        const { [deltaProp]: delta, ...rest } = data
        return this._patchRecord(context, id, rest, {
          delta: !!delta,
          nextVersion: getNextVersion(context, this._getVersionInfo()),
          checkedVersion: getCheckedVersion(context)
        })
      },

      'delete :id': async context => ({
        count: await this._deleteRecord(context, context.id)
      })
    }
  }

  #checkRelatedPaths(relatedPaths: string[]) {
    if (relatedPaths.length > 0) {
      if (!this.model.adapter) {
        throw new Error(
          `Unable to define \`graph.related\` of '${
            this.modelName
          }' before it is registered with an adapter.`
        )
      }
      checkRelatedPaths(
        this.model,
        relatedPaths,
        this.definition.path,
        model => this._getGraphRelations(model)
      )
    }
  }

  #checkGraph(data: Record<string, any>) {
    const { graph } = this.definition
    if (graph) {
      checkGraph(this.model, data, getRelatedPaths(graph), model =>
        this._getGraphRelations(model)
      )
    }
  }

  #createAuthorize(key: string, authorize: Authorize<any>): Authorize {
    return async context => {
      if (isRecordAction(key)) {
        const id = await this.resolveId(context, context.params.id)
        return isAuthorized(
          extendContext(context, {
            model: this.model,
            id,
            fetchRecord: (options?: RecordOptions<FindShape<Shape>>) =>
              this.fetchRecord(context, id, options)
          }),
          authorize
        )
      }
      return isAuthorized(
        extendContext(context, { model: this.model }),
        authorize
      )
    }
  }

  #createUploads(): MixinDefinition<any> | null {
    const { uploads } = this.definition
    if (uploads) {
      const { adapter } = this.model
      if (!adapter) {
        throw new Error(
          `Unable to define the uploads of '${
            this.modelName
          }' before it is registered with an adapter.`
        )
      }
      const assets = this._getModelAssets()
      const definitions =
        uploads === true
          ? assets
          : mapValues(pickBy(uploads, Boolean), (setting, name) => {
              if (!Object.hasOwn(assets, name)) {
                throw new Error(
                  `Unknown asset: '${name}' on '${this.modelName}'.`
                )
              }
              return setting === true
                ? assets[name]
                : { ...assets[name], ...setting }
            })
      if (Object.keys(definitions).length > 0) {
        return this._defineUploads(adapter, definitions)
      }
    }
    return null
  }

  // @overridable
  protected _setupVariables(_c: MiddlewareContext<any>): void {
    // To be overridden in sub-classes that expose extra context variables.
  }

  protected abstract _defineUploads(
    adapter: Adapter,
    definitions: Record<string, any>
  ): MixinDefinition<any>

  protected abstract _getModelAssets(): Record<string, Record<string, any>>

  protected abstract _getVersionInfo(): VersionInfo | null

  protected abstract _isRecord(value: unknown): value is Record<string, any>

  protected abstract _getRecordId(record: Record<string, any>): Id

  protected abstract _getRelationGraph(
    record: Record<string, any>
  ): RelationGraph

  protected abstract _getGraphRelations(model: Model): GraphRelation<Model>[]

  protected abstract _parseId(raw: unknown): Id

  protected abstract _isOrderableProperty(property: string): boolean

  protected abstract _createPropertyCondition(
    name: string,
    value: unknown
  ): Condition | undefined

  protected abstract _checkExists(
    context: RequestContext,
    id: Id,
    shape: Shape | undefined
  ): Promise<void>

  protected abstract _fetchRecord(
    context: RequestContext,
    id: Id,
    shape: Shape
  ): Promise<Record<string, any>>

  protected abstract _fetchRecords(
    context: RequestContext,
    options: FetchRecordsOptions<Shape, Condition>
  ): Promise<any>

  protected abstract _readVersion(
    context: RequestContext,
    id: Id,
    options: { lock: boolean }
  ): Promise<Version>

  protected abstract _createRecord(
    context: RequestContext,
    data: Record<string, any>
  ): Promise<{ id: Id; record: any }>

  protected abstract _patchRecord(
    context: RequestContext,
    id: Id,
    data: Record<string, any>,
    options: PatchRecordOptions
  ): Promise<Record<string, any>>

  protected abstract _deleteRecord(
    context: RequestContext,
    id: Id
  ): Promise<number>

  protected abstract _getUserChanges(
    context: RequestContext
  ): UserChangesConfig<Model>

  protected abstract _createRelationController(
    parentController: ControllerDefinition<any>,
    name: string,
    definition: RelationDef
  ): RelationController<Model, Id, Shape, Condition, RelationDef>
}
