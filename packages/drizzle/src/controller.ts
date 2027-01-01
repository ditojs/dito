import { and, eq, getColumns, type Column } from 'drizzle-orm'
import type { Many } from 'drizzle-orm/relations'
import {
  HttpError,
  createValidationError,
  type Actions,
  type Authorize,
  type ControllerDefinition,
  type Handler,
  type MixinDefinition,
  type RequestContext
} from '@ditojs/server'
import {
  ModelController,
  RelationController,
  defineListAction as defineServerListAction,
  extendContext,
  getRelationGraph,
  type ActionAuths,
  type AuthorizedActions,
  type BaseModelControllerDefinition,
  type FetchRecordsOptions,
  type GraphRelation,
  type LayeredAuthorize,
  type ListOptions as ServerListOptions,
  type MiddlewareContext,
  type PatchRecordOptions
} from '@ditojs/server/internal'
import { isArray, pick } from '@ditojs/utils'
import type { DrizzleAdapter } from './adapter.ts'
import type { Filter } from './filters.ts'
import {
  findById,
  findKeysById,
  findMany,
  type RecordScope
} from './loader.ts'
import { createNotFoundError } from './model.ts'
import { convertRow } from './dialects/index.ts'
import type { IdOf } from './recordData.ts'
import type {
  CheckedFind,
  HasQuery,
  IsAny,
  RecordOf,
  RelatedModel,
  ShapeNameOf,
  ShapeOf
} from './recordTypes.ts'
import type { Database } from './register.ts'
import { deleteRecord, insertRecord, patchRecord } from './save.ts'
import { getRecordModel, isRecord } from './serialize.ts'
import { buildWhere } from './shapes.ts'
import type {
  AnyModel,
  Find,
  Model,
  ModelRelation,
  Row,
  Shape,
  Where
} from './types.ts'
import { defineUploads, type UploadDefinition } from './uploads.ts'
import { getUserSettings } from './users.ts'
import { getVersionInfo, readVersion } from './version.ts'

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

export type ListOptions = ServerListOptions<Find>

type RecordOptions = Find | { find?: Find }

// The variables that model controllers add to the context of their actions,
// such as `({ model, fetchRecords }) => ...`.
// They are typed by the model and the `find` of the controller in the handlers
// written directly in its `actions`.
export interface ModelVariables<
  TModel extends AnyModel = AnyModel,
  TFind = any
> {
  model: TModel
  database: Database
  // Runs `find` of the controller, narrowed by `options` if given, with the
  // filters, order and range of the request, and `maxRows`.
  fetchRecords: IsUnclearFind<TModel, TFind> extends true
    ? (options?: ListOptions) => Promise<any>
    : FetchRecords<TModel, TFind>
  // In record actions (`:id`): the validated id of the record.
  id: IdOf<TModel> extends bigint ? string : IdOf<TModel>
  // In record actions (`:id`): loads the record with the controller's `find`,
  // narrowed by `options` if given, or responds with 404.
  fetchRecord: IsUnclearFind<TModel, TFind> extends true
    ? (options?: RecordOptions) => Promise<any>
    : FetchRecord<TModel, TFind>
}

type FindOf<TModel extends AnyModel> = ShapeOf<TModel> | ShapeNameOf<TModel>

// Finds within one with a `query` keep it, so their records are unclear too:
type IsUnclearFind<TModel extends AnyModel, TFind> =
  IsAny<TFind> extends true ? true : HasQuery<TModel, TFind>

type FindFunction = Extract<Find, (...args: any) => any>

type FoundRecord<TModel extends AnyModel, TFind> =
  TFind extends FindOf<TModel> ? RecordOf<TModel, TFind> : any

interface FetchRecord<TModel extends AnyModel, TOuter> {
  (): Promise<FoundRecord<TModel, TOuter>>
  <const TFind extends FindOf<TModel>>(
    find: TFind & CheckedFind<TModel, TFind>
  ): Promise<RecordOf<TModel, TFind>>
  <const TFind extends FindOf<TModel>>(options: {
    find: TFind & CheckedFind<TModel, TFind>
  }): Promise<RecordOf<TModel, TFind>>
  (options?: FindFunction | { find?: FindFunction }): Promise<any>
}

// With `range` in the request, lists also tell how many records there are:
type RecordList<TRecord> = TRecord[] | { results: TRecord[]; total: number }

interface FetchRecords<TModel extends AnyModel, TOuter> {
  (options?: {
    maxRows: number | undefined
  }): Promise<RecordList<FoundRecord<TModel, TOuter>>>
  <const TFind extends FindOf<TModel>>(
    find: TFind & CheckedFind<TModel, TFind>
  ): Promise<RecordList<RecordOf<TModel, TFind>>>
  <const TFind extends FindOf<TModel>>(options: {
    find: TFind & CheckedFind<TModel, TFind>
    maxRows?: number
  }): Promise<RecordList<RecordOf<TModel, TFind>>>
  (
    options?: FindFunction | { find?: FindFunction; maxRows?: number }
  ): Promise<any>
}

// The variables of a relation controller, with the validated id of its parent
// record:
export type RelationVariables<Variables = ModelVariables> = Variables & {
  parentId: any
}

export interface ModelControllerDefinition<Variables = ModelVariables>
  extends ControllerDefinition<Variables> {
  model: AnyModel
  find?: Find
  filters?: Record<string, Filter>
  maxRows?: number
  // Whether `post` and `patch :id` save nested relations with the record: those
  // that it owns, and links to existing records. `related` names the relations
  // whose records they also create or change, as paths such as `'sets.cuts'`.
  graph?: boolean | { related: string[] }
  uploads?: boolean | Record<string, boolean | ModelUploadSettings>
  relations?: Record<string, RelationDefinition<Variables>>
}

export interface RelationDefinition<Variables = ModelVariables>
  extends Omit<
    ModelControllerDefinition<RelationVariables<Variables>>,
    'model' | 'path' | 'relations' | 'uploads'
  > {}

// NOTE: Calls such as `defineAction()` within the definition are resolved
// before TypeScript knows its `model`, which is `never` then. They get the
// variables of any model.
type TypedVariables<TModel extends AnyModel, TFind> = [TModel] extends [never]
  ? ModelVariables
  : ModelVariables<NoInfer<TModel>, NoInferEach<TFind>>

// What the default actions return, and so `next()` in the handlers above them:
interface DefaultResults<TModel extends AnyModel, TFind> {
  'get': RecordList<DefaultRecord<TModel, TFind>>
  'post': DefaultRecord<TModel, TFind>
  'get :id': DefaultRecord<TModel, TFind>
  'patch :id': DefaultRecord<TModel, TFind>
  'delete :id': { count: number }
}

type DefaultRecord<TModel extends AnyModel, TFind> =
  IsUnclearFind<TModel, TFind> extends true ? any : FoundRecord<TModel, TFind>

type RelationDefinitions<TModel extends AnyModel> =
  TModel extends Model<any, infer TRelations>
    ? {
        // Only relations to many have controllers:
        [K in keyof TRelations]?: TRelations[K] extends Many<any>
          ? Omit<RelationDefinition, 'find' | 'actions'> & {
              find?:
                | RelatedFind<RelatedModel<TRelations[K]>>
                | ((context: RequestContext) => Find)
              actions?: Actions<
                RelationVariables<ModelVariables<RelatedModel<TRelations[K]>>>
              >
            }
          : never
      }
    : never

// The properties can also be columns of a join table, so be of any name:
type RelatedFind<TModel extends AnyModel> =
  | ShapeNameOf<TModel>
  | (Omit<ShapeOf<TModel>, 'properties'> & Pick<Shape, 'properties'>)

type RecordId = string | number
type ParentVariables = RelationVariables<{ parentKey: unknown }>

// Wraps each member of a union, as TypeScript doesn't distribute over a union
// that is wrapped as a whole:
type NoInferEach<T> = T extends unknown ? NoInfer<T> : never

export function defineModelController<
  TModel extends AnyModel,
  const TFind extends FindOf<TModel> = {},
  const Auth extends Authorize<ModelVariables> | undefined =
    | Authorize<ModelVariables>
    | undefined,
  const Auths extends ActionAuths = {},
  Mixins = unknown
>(
  definition: Omit<
    ModelControllerDefinition,
    'model' | 'authorize' | 'find' | 'mixins' | 'actions' | 'relations'
  > & {
    model: TModel
    authorize?: Auth
    mixins?: Mixins & readonly MixinDefinition<ModelVariables>[]
    find?:
      | (TFind & CheckedFind<TModel, TFind>)
      | ((context: RequestContext) => TFind)
    actions?: AuthorizedActions<
      Auths,
      LayeredAuthorize<Auth, Mixins>,
      TypedVariables<TModel, TFind>,
      DefaultResults<NoInfer<TModel>, NoInferEach<TFind>>
    >
    relations?: RelationDefinitions<TModel>
  }
): ControllerDefinition {
  return new DrizzleModelController(
    definition as ModelControllerDefinition
  ).define()
}

// Declare an action that lists the records of its controller, with its own
// `find` within what the controller finds, and its own `maxRows`:
export function defineListAction(
  options?: ListOptions
): Handler<Record<string, any>, any, ModelVariables> {
  return defineServerListAction<Find, ModelVariables>(options)
}

// Parse and validate an id value against `model`'s primary key column type,
// returning `null` when an integer id isn't a valid whole number in range:
export function parseId(
  model: AnyModel,
  raw: string | number
): RecordId | null {
  const column = model.getColumn(model.idColumn)
  const { dataType } = column
  const text = String(raw)
  if (/^(number|bigint)\b|int64$/.test(dataType) && !/^-?\d+$/.test(text)) {
    return null
  }
  if (/^number\b/.test(dataType)) {
    const id = Number(text)
    if (!Number.isSafeInteger(id)) return null
    if (dataType === 'number int32' && (id < -2147483648 || id > 2147483647)) {
      return null
    }
    return id
  }
  return text
}

function parseOrThrowId(model: AnyModel, raw: unknown): RecordId {
  const id = parseId(model, raw as string | number)
  if (id === null) {
    throw createValidationError(
      [
        {
          path: [model.idColumn],
          message: 'must be a whole number',
          code: 'invalid_type'
        }
      ],
      {
        message: `The provided data for the ${model.name} model is not valid`
      }
    )
  }
  return id
}

class DrizzleModelController extends ModelController<
  AnyModel,
  RecordId,
  Shape,
  Where,
  RelationDefinition<any>,
  DrizzleAdapter
> {
  declare relation?: DrizzleRelationController

  // @override
  protected override _defineUploads(
    adapter: DrizzleAdapter,
    definitions: Record<string, UploadDefinition>
  ) {
    return defineUploads(adapter, definitions)
  }

  // @override
  protected override _getModelAssets() {
    return this.model.assets
  }

  // @override
  protected override _getVersionInfo() {
    return getVersionInfo(this.model)
  }

  // @override
  protected override _isRecord(value: unknown): value is Record<string, any> {
    return isRecord(this.model, value)
  }

  // @override
  protected override _getRecordId(record: Record<string, any>): RecordId {
    return record[this.model.idColumn]
  }

  // @override
  protected override _getRelationGraph(record: Record<string, any>) {
    return getRelationGraph(
      record,
      (_item, model) =>
        Object.values(model.relations).map(({ name, model: related }) => [
          name,
          related
        ]),
      this.model
    )
  }

  // @override
  protected override _getGraphRelations(
    model: AnyModel
  ): GraphRelation<AnyModel>[] {
    return Object.values(model.relations).map(
      ({ name, model: related, owned, many, hasForeignKey, through }) => {
        const changesRelated = !hasForeignKey && !through
        return {
          name,
          model: related,
          owned,
          changesRelated,
          // Saves of these relations refuse other values themselves:
          isLink: () => true,
          unsupported: changesRelated && !many && !owned
        }
      }
    )
  }

  // @override
  protected override _parseId(raw: unknown): RecordId {
    return parseOrThrowId(this.model, raw)
  }

  // @override
  protected override _isOrderableProperty(property: string) {
    return (
      this.relation?.hasExtraColumn(property) || (
        Object.hasOwn(this.model.columns, property) &&
        !this.model.hidden.includes(property)
      )
    )
  }

  // @override
  protected override _createPropertyCondition(
    name: string,
    value: unknown
  ): Where | undefined {
    if (value === undefined) return undefined
    if (value === null) return { [name]: { isNull: true } }
    return isArray(value)
      ? { [name]: { in: value } }
      : { [name]: { eq: value } }
  }

  // @override
  protected override async _checkExists(
    context: RequestContext,
    id: RecordId,
    shape: Shape | undefined
  ) {
    const found = await findKeysById(
      context.database,
      this.model,
      id,
      [],
      shape,
      await this.relation?.getScope(context),
      context
    )
    if (!found) throw createNotFoundError(this.model, id)
  }

  // @override
  protected override async _fetchRecord(
    context: RequestContext,
    id: RecordId,
    shape: Shape
  ) {
    const row = await findById(
      context.database,
      this.model,
      id,
      shape,
      context,
      await this.relation?.getScope(context)
    )
    if (!row) throw createNotFoundError(this.model, id)
    return row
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
    }: FetchRecordsOptions<Shape, Where>
  ) {
    const extraWhere = filters.map(({ condition, negate }) =>
      negate ? { NOT: condition } : condition
    )
    return findMany(context.database, this.model, {
      shape,
      extraWhere,
      scope: await this.relation?.getScope(context),
      orderBy,
      range,
      maxRows,
      context
    })
  }

  // @override
  protected override _readVersion(
    context: RequestContext,
    id: RecordId,
    options: { lock: boolean }
  ) {
    return readVersion(this.model, context.database, id, options)
  }

  // @override
  protected override async _createRecord(
    context: RequestContext,
    data: Record<string, any>
  ) {
    const id = this.relation?.canRelate
      ? await this.relation.relateRecord(context, data)
      : ((await insertRecord(
          this.model.adapter,
          context.database,
          this.model,
          data,
          {
            graph: !!this.definition.graph,
            forcedValues: this.relation?.getValues(context)
          }
        )) as RecordId)
    return { id, record: await this.fetchRecord(context, id) }
  }

  // @override
  protected override async _patchRecord(
    context: RequestContext,
    id: RecordId,
    data: Record<string, any>,
    { delta, nextVersion, checkedVersion }: PatchRecordOptions
  ) {
    await patchRecord(
      this.model.adapter,
      context.database,
      this.model,
      id,
      data,
      {
        graph: !!this.definition.graph,
        delta,
        forcedValues: this.relation?.getValues(context),
        nextVersion,
        checkedVersion
      }
    )
    return this.fetchRecord(context, id)
  }

  // @override
  protected override async _deleteRecord(
    context: RequestContext,
    id: RecordId
  ) {
    return this.relation?.canRelate
      ? this.relation.unrelateRecord(context, id)
      : deleteRecord(this.model.adapter, context.database, this.model, id)
  }

  // @override
  protected override _getUserChanges({ database, user }: RequestContext) {
    const loginModel = getRecordModel(user)
    return {
      isLoginModel: (model: AnyModel) => !loginModel || model === loginModel,
      getModel: (model: AnyModel) => ({
        userSettings: getUserSettings(this.model.adapter, model),
        properties: model.columns,
        relations: Object.values(model.relations).map(
          ({ name, model: related, owned }) => ({
            name,
            model: related,
            owned,
            getId: (row: Row) => row[related.idColumn]
          })
        )
      }),
      readProperties: (model: AnyModel, id: unknown, properties: string[]) =>
        findKeysById(database, model, id, properties)
    }
  }

  // @override
  protected override _createRelationController(
    parentController: ControllerDefinition<any>,
    name: string,
    definition: RelationDefinition<any>
  ) {
    return new DrizzleRelationController(
      this,
      parentController,
      name,
      definition
    )
  }
}

class DrizzleRelationController extends RelationController<
  AnyModel,
  RecordId,
  Shape,
  Where,
  RelationDefinition<any>
> {
  #relation!: ModelRelation
  #extraColumns: Record<string, Column> = {}
  #linkColumns: Record<string, Column> = {}
  #parentKeys = new WeakMap<Request, Promise<unknown>>()

  // @override
  override get canRelate() {
    return !!this.#relation.through || !this.#relation.owned
  }

  hasExtraColumn(property: string) {
    return Object.hasOwn(this.#extraColumns, property)
  }

  // @override
  protected override _validateRelation() {
    const { model: parentModel, definition } = this.parent
    const { path } = definition
    if (!parentModel.adapter) {
      throw new Error(
        `Unable to define the relations of '${path}' before it is registered ` +
        'with an adapter.'
      )
    }
    const relation = Object.hasOwn(parentModel.relations, this.name)
      ? parentModel.relations[this.name]
      : undefined
    if (!relation) {
      throw new Error(`Unknown relation: '${this.name}' in '${path}'.`)
    }
    if (!relation.many) {
      throw new Error(
        `Unsupported relation: '${this.name}' in '${
          path
        }' holds a single record.`
      )
    }
    this.#relation = relation
    if (relation.through) {
      const { table, extras } = relation.through
      this.#linkColumns = getColumns(table) as Record<string, Column>
      this.#extraColumns = Object.fromEntries(
        extras.map(key => [key, this.#linkColumns[key]])
      )
    }
  }

  // @override
  protected override _getRelatedModel() {
    return this.#relation.model
  }

  // @override
  protected override async _setupParent(
    c: MiddlewareContext<ParentVariables>,
    parentContext: RequestContext
  ) {
    c.set('parentKey', await this.#resolveParentKey(parentContext))
  }

  // @override
  protected override _createModelController(
    definition: BaseModelControllerDefinition<
      AnyModel,
      Shape,
      Where,
      RelationDefinition<any>
    >
  ) {
    return new DrizzleModelController(definition, this)
  }

  #resolveParentKey(context: RequestContext): Promise<unknown> {
    const request = context.req.raw
    if (!this.#parentKeys.has(request)) {
      const parentId = this.getParentId(context)
      const parentModel = this.parent.model
      // Always expose the parent id as `params.id`, also when called from
      // child `authorize` (`fetchRecord`) before `setupParent` runs:
      const parentContext = extendContext(context, {
        params: { ...context.params, id: context.params.parentId! }
      })
      this.#parentKeys.set(
        request,
        findKeysById(
          context.database,
          parentModel,
          parentId,
          [this.#relation.from],
          this.parent.resolveFind(parentContext),
          undefined,
          parentContext
        ).then(parent => {
          if (parent?.[this.#relation.from] == null) {
            throw createNotFoundError(parentModel, parentId)
          }
          return parent[this.#relation.from]
        })
      )
    }
    return this.#parentKeys.get(request)!
  }

  async getScope(context: RequestContext): Promise<RecordScope> {
    const parentKey = await this.#resolveParentKey(context)
    const { model: targetModel, to, through, where } = this.#relation
    if (through) {
      const { table, from, to: linkTo } = through
      return {
        condition: and(
          eq(this.#linkColumns[from], parentKey),
          buildWhere(targetModel, where)
        )!,
        join: {
          table,
          on: eq(this.#linkColumns[linkTo], targetModel.getColumn(to)),
          columns: this.#extraColumns
        }
      }
    }
    return {
      condition: and(
        eq(targetModel.getColumn(to), parentKey),
        buildWhere(targetModel, where)
      )!
    }
  }

  getValues(context: RequestContext): Row | undefined {
    if (!this.#relation.through && this.#relation.owned) {
      return { [this.#relation.to]: getParentKey(context) }
    }
  }

  async relateRecord(context: RequestContext, data: Row): Promise<RecordId> {
    const { model: targetModel, to, through, where } = this.#relation
    if (through) {
      const { table, from, to: linkTo, extras } = through
      const { id, row } = await findRelated(
        context,
        targetModel,
        [to],
        data,
        where
      )
      const { dialect } = targetModel
      const link = convertRow(dialect, table, {
        [from]: getParentKey(context),
        [linkTo]: row[to],
        ...pick(data, extras)
      })
      await dialect.write(context.database, database =>
        database.insert(table).values(link)
      )
      return id
    }
    const { id } = await findRelated(context, targetModel, [], data, where)
    await patchRecord(
      targetModel.adapter,
      context.database,
      targetModel,
      id,
      { [to]: getParentKey(context) },
      { fromClient: false }
    )
    return id
  }

  async unrelateRecord(context: RequestContext, id: RecordId) {
    const { model: targetModel, to, through, where } = this.#relation
    if (through) {
      const { table, from, to: linkTo } = through
      const target = await findKeysById(
        context.database,
        targetModel,
        id,
        [to],
        where ? { where } : undefined,
        undefined,
        context
      )
      if (!target) return 0
      const fromCol = this.#linkColumns[from]
      const toCol = this.#linkColumns[linkTo]
      const { dialect } = targetModel
      return dialect.write(context.database, database =>
        dialect.deleteRows(
          database,
          table,
          and(eq(fromCol, getParentKey(context)), eq(toCol, target[to])),
          toCol
        )
      )
    }
    const scope = await this.getScope(context)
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

function getParentKey(context: RequestContext) {
  return (context as RequestContext<any, any, ParentVariables>).parentKey
}

// Find the record that a request relates by its id, loading `keys`:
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
  const id = parseOrThrowId(model, rawId)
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
