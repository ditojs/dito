import type {} from '@ditojs/auth'
import type { ControllerDefinition, RequestContext } from '@ditojs/server'
import {
  ModelController,
  RelationController,
  checkUnboundedMaxRows,
  createRequestContext,
  extendContext,
  getRelationGraph,
  type BaseModelControllerDefinition,
  type FetchRecordsOptions,
  type GraphRelation,
  type MiddlewareContext,
  type PatchRecordOptions,
  type Version,
  type VersionInfo
} from '@ditojs/server/internal'
import {
  hasMixin,
  isArray,
  isEmpty,
  isObject,
  isPlainObject,
  pick,
  pickBy
} from '@ditojs/utils'
import { HasManyRelation } from 'objection'
import { defineUploads, type UploadDefinition } from './defineUploads.ts'
import type { Condition, Filter } from './filters.ts'
import { getRecordId } from './getRecordId.ts'
import type { ListOptions, RecordOptions } from './lists.ts'
import { UserMixin } from './mixins/UserMixin.ts'
import type { Id, Model } from './models/index.ts'
import type { ObjectionAdapter } from './ObjectionAdapter.ts'
import type { QueryBuilder } from './query/index.ts'
import { applyShape, getCheckShape, type Find, type Shape } from './shapes.ts'

declare module '@ditojs/server' {
  interface ActionSettings {
    // Allow forms to send changed properties and rows of records only, on
    // `patch :id` of models with a version.
    delta?: boolean
  }
}

type ModelUploadSettings = Pick<
  UploadDefinition,
  'maxSize' | 'extensions' | 'maxFiles' | 'authorize'
>

// The variables that model controllers add to the context of their actions,
// such as `({ model, fetchRecords }) => ...`.
export interface ModelVariables {
  model: typeof Model
  // A query of the model, with the controller's `find` and the action's
  // transaction.
  createQuery: () => QueryBuilder<any>
  // Runs `find` of the controller, narrowed by `options` if given, with the
  // filters, order and range of the request, and `maxRows`.
  fetchRecords: (options?: ListOptions) => Promise<any>
  // In record actions (`:id`): the validated id of the record. Its type depends
  // on the model's id column, so it is `any`.
  id: any
  // In record actions (`:id`): loads the record with the controller's `find`,
  // narrowed by `options` if given, or responds with 404.
  fetchRecord: (options?: RecordOptions) => Promise<any>
}

// The variables of a relation controller, with the validated id of its parent
// record:
export type RelationVariables<Variables = ModelVariables> = Variables & {
  parentId: any
}

export interface ModelControllerDefinition<Variables = ModelVariables>
  extends ControllerDefinition<Variables> {
  model: typeof Model
  // What records of the model the controller finds, and what it loads of them.
  // A shape, a name in `model.shapes`, or a function of the request context.
  find?: Find
  // The filters that `filter=` query parameters of lists can name, each a Zod
  // schema for the property of the same name, or from `defineFilter()`.
  filters?: Record<string, Filter>
  // The most rows that a list returns, with or without a `range`. Default 1000.
  maxRows?: number
  // Whether `post` and `patch :id` save nested relations with the record: those
  // that it owns, and links to existing records. `related` names the relations
  // whose records they also create or change, as paths such as `'sets.cuts'`.
  graph?: boolean | { related: string[] }
  // Sub-controllers for relations of the model, keyed by relation name.
  relations?: Record<string, RelationDefinition<Variables>>
  // Upload actions for the model's assets: `true` for all of them, or an
  // object keyed by data path, with `true` or overrides of `maxSize`,
  // `maxFiles` and `authorize`.
  uploads?: boolean | Record<string, boolean | ModelUploadSettings>
}

export interface RelationDefinition<Variables = ModelVariables>
  extends Omit<
    ModelControllerDefinition<RelationVariables<Variables>>,
    'model' | 'path' | 'relations' | 'uploads'
  > {}

interface ObjectionRelation {
  name: string
  relatedModelClass: typeof Model
  ownerProp: { props: string[] }
  relatedProp: { props: string[] }
  joinTableExtras: { aliasProp: string }[]
  isOneToOne(): boolean
}

// Declare a controller for a model, with default handlers for `get`, `post`,
// `get :id`, `patch :id` and `delete :id`, and sub-controllers for `relations`.
export function defineModelController(
  definition: ModelControllerDefinition
): ControllerDefinition {
  return new ObjectionModelController(definition).define()
}

class ObjectionModelController extends ModelController<
  typeof Model,
  Id,
  Shape,
  Condition,
  RelationDefinition<any>,
  ObjectionAdapter
> {
  declare relation?: ObjectionRelationController

  // @override
  protected override _defineUploads(
    adapter: ObjectionAdapter,
    definitions: Record<string, UploadDefinition>
  ) {
    return defineUploads(adapter, definitions)
  }

  #createModelQuery(context: RequestContext): QueryBuilder<Model> {
    return (
      this.relation?.createQuery(context) ??
      this.model.query(context.database)
    )
  }

  #createQuery(context: RequestContext, shape?: Shape): QueryBuilder<Model> {
    return applyShape(
      this.#createModelQuery(context),
      shape ?? this.resolveFind(context) ?? {}
    )
  }

  // Objection can't save graphs through relations or `where` conditions:
  #createGraphQuery(context: RequestContext): QueryBuilder<Model> {
    return applyShape(
      this.model.query(context.database),
      this.resolveFind(context) ?? {}
    ).clearWhere()
  }

  // @override
  protected override _setupVariables(c: MiddlewareContext<ModelVariables>) {
    // Read the context on each call, for the transaction of the action:
    c.set('createQuery', () => this.#createQuery(createRequestContext(c)))
  }

  // @override
  protected override _getModelAssets() {
    return this.model.definition.assets ?? {}
  }

  // @override
  protected override _getVersionInfo(): VersionInfo | null {
    const property = this.model.versionProperty
    return property
      ? {
          property,
          isInteger: (
            this.model.definition.properties[property]?.type === 'integer'
          )
        }
      : null
  }

  // @override
  protected override _isRecord(value: unknown): value is Record<string, any> {
    return value instanceof this.model
  }

  // @override
  protected override _getRecordId(record: Record<string, any>): Id {
    return record.$id()
  }

  // @override
  protected override _getRelationGraph(record: Record<string, any>) {
    return getRelationGraph(record, item =>
      Object.keys((item as Model).constructor.getRelations())
    )
  }

  // @override
  protected override _getGraphRelations(
    model: typeof Model
  ): GraphRelation<typeof Model>[] {
    return Object.values(getRelations(model)).map(relation => {
      const { name, relatedModelClass } = relation
      const { owner, graphOptions } = model.definition.relations[name]!
      const { added = 'relate', removed } = graphOptions ?? {}
      const keys = relation.relatedProp.props
      return {
        name,
        model: relatedModelClass,
        owned: !!owner,
        // With these settings, links also write or delete the related records:
        changesRelated: (
          relation instanceof HasManyRelation ||
          added !== 'relate' ||
          removed === 'delete'
        ),
        // Without its key, which isn't saved if it is hidden, a record is new:
        isLink: value => (
          isObject(value) && (
            value[relatedModelClass.uidRefProp] != null ||
            keys.every(
              key => value[key] != null && isWritable(relatedModelClass, key)
            )
          )
        )
      }
    })
  }

  // @override
  protected override _parseId(raw: unknown): Id {
    return getRecordId(this.model, raw as Id)
  }

  // @override
  protected override _isOrderableProperty(propertyName: string) {
    const property = this.model.getProperty(propertyName)
    return (
      !!property &&
      !property.hidden &&
      !property.computed &&
      propertyName !== this.model.uidProp &&
      propertyName !== this.model.uidRefProp
    )
  }

  // @override
  protected override _createPropertyCondition(
    name: string,
    value: unknown
  ): Condition {
    return isArray(value)
      ? query => query.whereIn(name, value)
      : { [name]: value }
  }

  // @override
  protected override async _checkExists(
    context: RequestContext,
    id: Id,
    shape: Shape | undefined
  ) {
    await this.relation?.checkParent(context)
    await applyShape(
      this.#createModelQuery(context),
      getCheckShape(this.model, shape)
    )
      .findById(id)
      .throwIfNotFound()
  }

  // @override
  protected override async _fetchRecord(
    context: RequestContext,
    id: Id,
    shape: Shape
  ) {
    await this.relation?.checkParent(context)
    return this.#createQuery(context, shape).findById(id).throwIfNotFound()
  }

  // @override
  protected override async _fetchRecords(
    context: RequestContext,
    {
      shape,
      filters,
      orderBy,
      range,
      maxRows
    }: FetchRecordsOptions<Shape, Condition>
  ) {
    await this.relation?.checkParent(context)
    const query = this.#createQuery(context, shape)
    if (orderBy) {
      query.clearOrder()
      const tableRef = query.tableRefFor(this.model)
      for (const [property, order] of orderBy) {
        const direction = order.startsWith('desc') ? 'desc' : 'asc'
        const nulls = order.endsWith('first')
          ? 'first'
          : order.endsWith('last')
            ? 'last'
            : undefined
        const column = `${tableRef}.${property}`
        if (nulls) {
          query.orderBy(column, direction, nulls)
        } else {
          query.orderBy(column, direction)
        }
      }
    }
    for (const { condition, negate } of filters) {
      if (negate) {
        query.whereNot(condition)
      } else {
        query.where(condition)
      }
    }
    if (range) {
      return query.range(range[0], range[1])
    }
    if (maxRows === Infinity || query.has('limit')) {
      return query
    }
    // Fetch one extra row to know whether more than `maxRows` exist:
    const records = await query.limit(maxRows + 1)
    checkUnboundedMaxRows(records.length, maxRows)
    return records
  }

  // @override
  protected override async _readVersion(
    { database }: RequestContext,
    id: Id,
    { lock }: { lock: boolean }
  ): Promise<Version> {
    const property = this.model.versionProperty!
    const query = this.model
      .query(database)
      .findById(id)
      .select(property)
      .throwIfNotFound()
    if (lock && database.isTransaction) {
      query.forUpdate()
    }
    const record = await query
    return (record[property] as Version) ?? null
  }

  // @override
  protected override async _createRecord(
    context: RequestContext,
    data: Record<string, any>
  ) {
    const query = this.#createQuery(context)
    const record =
      this.relation && !this.relation.isOwned
        ? await this.relation.relateRecord(query, data)
        : this.definition.graph
          ? await query.insertGraphAndFetch(
              getWritableData(this.model, data, { isInsert: true })
            )
          : await query.insertAndFetch(
              getWritableData(this.model, data, { isInsert: true })
            )
    const id = record.$id()
    // Make sure the saved record still matches the controller's `find`/relation
    // so the transaction rolls back if not:
    await this.checkExists(context, id)
    return { id, record }
  }

  // @override
  protected override async _patchRecord(
    context: RequestContext,
    id: Id,
    data: Record<string, any>,
    { delta, nextVersion }: PatchRecordOptions
  ) {
    const idProperties = Object.keys(this.model.getReference(id))
    const writableData = getWritableData(
      this.model,
      pickBy(data, (_value, key) => !idProperties.includes(key))
    )
    // Keep the version when an empty delta changes nothing:
    if (delta && isEmpty(writableData)) {
      return this.#createQuery(context).findById(id).throwIfNotFound()
    }
    Object.assign(writableData, nextVersion)
    const save = this.definition.graph
      ? this.#createGraphQuery(context).patchGraphAndFetchById(
          id,
          writableData,
          { delta }
        )
      : this.#createQuery(context).patchAndFetchById(id, writableData)
    const record = await save.throwIfNotFound()
    await this.checkExists(context, record.$id())
    return record
  }

  // @override
  protected override async _deleteRecord(context: RequestContext, id: Id) {
    const query = this.#createQuery(context).findById(id).throwIfNotFound()
    return this.relation && !this.relation.isOwned
      ? query.unrelate()
      : query.delete()
  }

  // @override
  protected override _getUserChanges({ database, user }: RequestContext) {
    const getUserSettings = (model: typeof Model) => {
      const settings = model.adapter.getUserSettings(model)
      const { properties, propertyChanges } = settings
      return { username: properties.username, propertyChanges }
    }
    const loginModel = (user as Model | null)?.constructor as
      typeof Model | undefined
    return {
      // Models that share a table, as sub-classes can, store the same users,
      // so the settings of the logged-in user's model count for all of them:
      isLoginModel: (model: typeof Model) => (
        !loginModel ||
        model.adapter === loginModel.adapter &&
        model.tableName === loginModel.tableName
      ),
      getModel: (model: typeof Model) => ({
        userSettings: hasMixin(model, UserMixin)
          ? getUserSettings(loginModel ?? model)
          : undefined,
        properties: model.definition.properties,
        relations: Object.values(getRelations(model)).map(
          ({ name, relatedModelClass }) => ({
            name,
            model: relatedModelClass,
            owned: !!model.definition.relations[name]!.owner,
            getId: (related: Record<string, any>) => {
              const ids = relatedModelClass
                .getIdPropertyArray()
                .map(property => related[property])
              return ids.some(id => id == null) ? null : ids
            }
          })
        )
      }),
      readProperties: async (model: typeof Model, id: unknown) =>
        await model.query(database).findById(id as Id)
    }
  }

  // @override
  protected override _createRelationController(
    parentController: ControllerDefinition<any>,
    name: string,
    definition: RelationDefinition<any>
  ) {
    return new ObjectionRelationController(
      this,
      parentController,
      name,
      definition
    )
  }
}

class ObjectionRelationController extends RelationController<
  typeof Model,
  Id,
  Shape,
  Condition,
  RelationDefinition<any>
> {
  #relation!: ObjectionRelation
  #parentChecks = new WeakMap<Request, Promise<void>>()
  isOwned = false

  // @override
  override get canRelate() {
    return !this.isOwned
  }

  // @override
  protected override _validateRelation() {
    const { model, definition } = this.parent
    const { path } = definition
    if (!model.isInitialized) {
      throw new Error(
        `Unable to define the relations of '${
          path
        }' before the setup of the app.`
      )
    }
    const relation = getRelations(model)[this.name]
    if (!relation) {
      throw new Error(`Unknown relation: '${this.name}' in '${path}'.`)
    }
    if (relation.isOneToOne()) {
      throw new Error(
        `Unsupported relation: '${this.name}' in '${
          path
        }' holds a single record.`
      )
    }
    this.#relation = relation
    this.isOwned = !!model.definition.relations[this.name]?.owner
  }

  // @override
  protected override _getRelatedModel(): typeof Model {
    return this.#relation.relatedModelClass
  }

  // @override
  protected override _setupParent(
    _c: MiddlewareContext<any>,
    parentContext: RequestContext
  ) {
    return this.checkParent(parentContext)
  }

  checkParent(context: RequestContext): Promise<void> {
    const request = context.req.raw
    if (!this.#parentChecks.has(request)) {
      const parentId = this.getParentId(context)
      // Always expose the parent id as `params.id`, also when called from
      // child `authorize` (`fetchRecord`) before `setupParent` runs:
      const parentContext = extendContext(context, {
        params: { ...context.params, id: context.params.parentId! }
      })
      this.#parentChecks.set(
        request,
        this.parent.checkExists(parentContext, parentId, { force: true })
      )
    }
    return this.#parentChecks.get(request)!
  }

  // @override
  protected override _createModelController(
    definition: BaseModelControllerDefinition<
      typeof Model,
      Shape,
      Condition,
      RelationDefinition<any>
    >
  ) {
    return new ObjectionModelController(definition, this)
  }

  // Shapes name the table of the related model, not the alias of
  // `relatedQuery()`:
  createQuery(context: RequestContext): QueryBuilder<Model> {
    return this.parent.model
      .relatedQuery(this.name, context.database)
      .for(this.getParentId(context))
      .alias(this._getRelatedModel().tableName)
  }

  async relateRecord(
    query: QueryBuilder<Model>,
    data: Record<string, any>
  ): Promise<Model> {
    const relatedModel = this._getRelatedModel()
    const [idProperty] = relatedModel.getIdPropertyArray()
    const id = getRecordId(relatedModel, data[idProperty])
    // Join tables can have extra columns, such as an order:
    const extras = this.#relation.joinTableExtras.map(
      ({ aliasProp }) => aliasProp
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

function getRelations(model: typeof Model) {
  return model.getRelations() as Record<string, ObjectionRelation>
}

function isWritable(
  { hiddenAttributes, versionProperty }: typeof Model,
  key: string
) {
  return !hiddenAttributes.includes(key) && key !== versionProperty
}

// Keep what clients may write, also in the related records of graphs: not the
// properties that are hidden from them, nor the versions that saves count, nor
// database-generated ids on inserts.
function getWritableData(
  model: typeof Model,
  data: Record<string, any>,
  { isInsert = false } = {}
): Record<string, any> {
  const generatedId = isInsert ? getGeneratedIdProperty(model) : null
  const relations = getRelations(model)
  const definitions = model.definition.relations
  const isBlockedBelongsTo = (name: string) => (
    definitions[name]?.relation === 'belongsTo' &&
    relations[name].ownerProp.props.some(prop => !isWritable(model, prop))
  )
  const getRelatedData = (name: string, value: unknown) =>
    isPlainObject(value)
      ? getWritableData(relations[name].relatedModelClass, value, {
          isInsert: isInsert && !!definitions[name]?.owner
        })
      : value
  return Object.fromEntries(
    Object.entries(data)
      .filter(
        ([key]) => (
          isWritable(model, key) &&
          key !== generatedId &&
          !isBlockedBelongsTo(key)
        )
      )
      .map(([key, value]) => [
        key,
        relations[key]
          ? isArray(value)
            ? value.map(related => getRelatedData(key, related))
            : getRelatedData(key, value)
          : value
      ])
  )
}

// Migrations turn single, optional integer primary keys into `increments()`:
function getGeneratedIdProperty(model: typeof Model): string | null {
  const ids = model.getIdPropertyArray()
  if (ids.length === 1) {
    const [id] = ids
    const property = model.getProperty(id)
    if (
      property?.type === 'integer' &&
      !property.required &&
      !property.foreign
    ) {
      return id
    }
  }
  return null
}
