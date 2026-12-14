import { isObject, isArray, asArray, isEmpty } from '@ditojs/utils'
import { Controller } from './Controller.ts'
import { deltaProp } from '../graph/records.ts'
import { parseHandlerDefinition } from '../utils/handler.ts'
import { ControllerError, ValidationError } from '../errors/index.ts'
import { checkConfirmedAccess } from '../utils/authentication.ts'
import { addNextVersion, sendRecordVersion } from './version.ts'
import type { Actions, Authorize, HandlerDefinition } from './Controller.ts'
import type ControllerAction from './ControllerAction.ts'
import type { Model, ModelClass } from '../models/Model.ts'
import type { QueryBuilder } from '../query/index.ts'
import type { Knex } from 'knex'
import type { Context, OrArrayOf, OrPromiseOf, PlainObject } from '../types.ts'

export type Modify = (query: QueryBuilder, trx?: Knex.Transaction) => unknown
export type Execute = (
  query: QueryBuilder,
  trx?: Knex.Transaction
) => OrPromiseOf<unknown>

interface MemberOptions {
  query?: PlainObject
  modify?: Modify | null
  forUpdate?: boolean
}

const recordVersionAction = 'get record-version'

// Abstract base class for ModelController and RelationController
export class CollectionController extends Controller {
  graph = false
  // Whether forms of graph controllers save only their delta, see
  // `graph/records.js`:
  delta = false
  // The member `patch` action, whose `takesDelta` decides whether member
  // responses send the record graph for deltas:
  patchAction: ControllerAction | null = null
  scope: OrArrayOf<string> | null = null
  relate = false
  unrelate = false
  modelClass: ModelClass = null! // To be defined by sub-classes
  isOneToOne = false
  idParam: string = null! // Set by `configure()`
  idValidator: Model = null! // Set by `setup()`

  // @override
  configure() {
    super.configure()
    this.idParam = this.level ? `id${this.level}` : 'id'
  }

  // @override
  setupAction(
    type: string,
    actions: Actions,
    name: string,
    definition: HandlerDefinition | null,
    authorize: Authorize
  ) {
    const action = super.setupAction(
      type,
      actions,
      name,
      definition,
      authorize
    )
    if (type === 'member' && name === 'patch') {
      this.patchAction = action
    }
    // Members with a version also answer with only their version, authorized
    // like `get`, see `sendRecordVersion()`:
    if (
      type === 'member' &&
      name === 'get' &&
      this.modelClass.versionProperty
    ) {
      if (actions[recordVersionAction]) {
        throw new ControllerError(
          this,
          `The action '${recordVersionAction}' is reserved for the version ` +
          'of members.'
        )
      }
      super.setupAction(
        type,
        actions,
        recordVersionAction,
        parseHandlerDefinition({ handler: sendRecordVersion, core: true }),
        authorize
      )
    }
    return action
  }

  // @override
  setup() {
    // Create a dummy model instance to validate the requested id against.
    // This happens here and not in `configure()`, so that sub-classes can
    // resolve `modelClass` after `super.configure()`, see `ModelController`.
    // eslint-disable-next-line new-cap
    this.idValidator = new this.modelClass()
    this.logController()
    this.setProperty('collection', this.setupActions('collection'))
    this.setProperty(
      'member',
      this.isOneToOne ? {} : this.setupActions('member')
    )
    this.setProperty('assets', this.setupAssets())
  }

  // @override
  setupAssets() {
    const { modelClass } = this
    if (this.assets === true) {
      this.assets = modelClass.definition.assets || null
    } else if (isObject(this.assets)) {
      // Merge in the assets definition from the model into the assets config.
      // That way, we can still use `allow` and `authorize` to control the
      // upload access, while keeping the assets definitions in one central
      // location on the model.
      this.assets = {
        ...modelClass.definition.assets,
        ...this.assets
      }
    } else {
      this.assets = null
    }
    // Now call `super.setupAssets()` which performs the usual inheritance /
    // allow / authorize tricks:
    return super.setupAssets()
  }

  // @override
  getPath(type: string, path: string) {
    return type === 'member'
      ? path
        ? `:${this.idParam}/${path}`
        : `:${this.idParam}`
      : path
  }

  getMemberId(ctx: Context): unknown {
    return this.validateId(ctx.params[this.idParam])
  }

  getContextWithMemberId(ctx: Context, memberId = this.getMemberId(ctx)) {
    return ctx.extend({ memberId })
  }

  getModelId(model: PlainObject) {
    const idProperty = this.modelClass.getIdProperty()
    // Handle both composite keys and normal ones.
    return isArray(idProperty)
      ? idProperty.map(property => model[property])
      : model[idProperty]
  }

  getCollectionIds(ctx: Context) {
    return asArray(ctx.request.body).map(
      (model: PlainObject) => this.validateId(this.getModelId(model))
    )
  }

  validateCollectionBody(ctx: Context) {
    const { body } = ctx.request
    if (this.graph || isArray(body)) {
      // Updates need the ids of all models, new ones are created with POST:
      const ids = this.modelClass.getIdPropertyArray()
      if (
        asArray(body).some((model: PlainObject) =>
          ids.some(key => model?.[key] == null)
        )
      ) {
        throw new ValidationError({
          type: 'BodyValidation',
          message: (
            'Updating a collection requires models with ids, ' +
            'new models are created with POST'
          )
        })
      }
    } else {
      // Objection only updates collections through arrays, as its
      // `patchAndFetch()` & co. are instance-only for objects:
      throw new ValidationError({
        type: 'BodyValidation',
        message: 'Updating a collection requires an array of models'
      })
    }
  }

  getIds(ctx: Context) {
    // Returns the model ids that this request concerns, read from the param
    // for member ids, and from the payload for collection ids. Only actions
    // call it:
    const { type } = ctx.action!
    return type === 'member'
      ? [this.getMemberId(ctx)]
      : type === 'collection'
        ? this.getCollectionIds(ctx)
        : []
  }

  validateId(id: unknown) {
    const reference = this.modelClass.getReference(id)
    // This validates and coerces at the same time, so extract the coerced id
    // from `reference` again afterwards.
    this.idValidator.$validate(reference, {
      coerceTypes: true,
      patch: true
    })
    const values = Object.values(reference)
    return values.length > 1 ? values : values[0]
  }

  async getMember(
    ctx: Context,
    base: { scope?: OrArrayOf<string> | null } = this,
    { query = {}, modify = null, forUpdate = false }: MemberOptions = {}
  ): Promise<Model | null> {
    // Go through `member.get` where it's routed, so that its overrides also
    // control the members of `from: 'member'` parameters and `$owner` checks.
    // Overrides may call `modify` without `trx`, so use `ctx.transaction`:
    const modifyMember = (builder: QueryBuilder) => {
      this.setupQuery(builder, base)
      builder.modify(modify)
      if (forUpdate) {
        lockForUpdate(this, builder, ctx.transaction)
      }
    }
    return this.member.get
      ? this.member.get.call(
          this.member,
          ctx.extend({ filteredQuery: query }),
          modifyMember
        )
      : this.fetchMember(ctx, { id: ctx.memberId, query, modify: modifyMember })
  }

  async fetchMember(
    ctx: Context,
    {
      id,
      query = {},
      modify = null,
      forUpdate = false
    }: MemberOptions & { id: unknown }
  ) {
    return this.execute(ctx, (builder, trx) =>
      builder
        // One-to-one relations have no member ids, as their member is the
        // single related model that their query returns. Still respect ids
        // that overrides pass explicitly.
        .modify((builder: QueryBuilder) =>
          this.isOneToOne && id == null
            ? builder.first()
            : builder.findById(id)
        )
        .find(query, this.allowParam)
        .throwIfNotFound()
        .modify(getModify(modify, trx))
        .modify(
          (builder: QueryBuilder) => (
            forUpdate && lockForUpdate(this, builder, trx)
          )
        )
    )
  }

  query(trx?: Knex.Transaction) {
    return this.setupQuery(this.modelClass.query(trx))
  }

  setupQuery(
    query: QueryBuilder,
    base: { scope?: OrArrayOf<string> | null } = this
  ) {
    const { scope } = base
    const { allowScope, allowFilter } = this

    const asAllowArray = (value: OrArrayOf<string> | false) =>
      value === false ? [] : asArray(value)

    if (allowScope !== undefined && allowScope !== true) {
      query.allowScope(
        ...asAllowArray(allowScope),
        // Also include the scopes defined by scope so these can pass through.
        ...asArray(scope)
      )
    }
    if (allowFilter !== undefined && allowFilter !== true) {
      query.allowFilter(...asAllowArray(allowFilter))
    }
    if (scope) {
      query.withScope(...asArray(scope))
    }
    return query
  }

  async execute(..._args: [ctx: Context, execute: Execute]): Promise<any> {
    // Does nothing in base class.
    // Overrides are in ModelController and RelationController, resolving to
    // whatever the queries of `execute()` return.
  }

  async executeAndFetch(
    action: 'insert' | 'update' | 'patch',
    ctx: Context,
    modify?: Modify | null,
    body: OrArrayOf<PlainObject> = ctx.request.body
  ) {
    await checkUserChanges(
      ctx,
      this.modelClass,
      action,
      asArray(body).map((model): [unknown, PlainObject] => [
        this.getModelId(model),
        model
      ])
    )
    const name = `${action}${this.graph ? 'Graph' : ''}AndFetch` as const
    return this.execute(ctx, (query, trx) =>
      query[name](body).modify(getModify(modify, trx))
    )
  }

  async executeAndFetchById(
    action: 'update' | 'patch',
    ctx: Context,
    modify?: Modify | null,
    body: PlainObject = ctx.request.body
  ) {
    await checkUserChanges(ctx, this.modelClass, action, [
      [ctx.memberId, body]
    ])
    // Deltas pass their marker on as an option. Empty deltas change nothing, so
    // they only fetch the record and keep its version:
    const { [deltaProp]: delta, ...rest } = body ?? {}
    if (delta && isEmpty(rest)) {
      return this.fetchMember(ctx, { id: ctx.memberId, modify })
    }
    const name = `${action}${this.graph ? 'Graph' : ''}AndFetchById` as const
    const data = addNextVersion(ctx, this.modelClass, delta ? rest : body)
    return this.execute(ctx, (query, trx) =>
      query[name](ctx.memberId, data, delta ? { delta } : undefined)
        .throwIfNotFound()
        .modify(getModify(modify, trx))
    )
  }

  async relateAndFetch(ctx: Context, modify?: Modify | null) {
    await checkUserChanges(
      ctx,
      this.modelClass,
      'relate',
      asArray(ctx.request.body).map(
        (model: PlainObject): [unknown, PlainObject] => [
          this.getModelId(model),
          model
        ]
      )
    )
    // Use patchGraphAndFetch() to insert the model and relate the existing
    // models in its graph. RelationController overrides this to relate models
    // through its relation instead.
    return this.execute(ctx, (query, trx) =>
      query
        .patchGraphAndFetch(ctx.request.body)
        .modify(getModify(modify, trx))
    )
  }

  collection = this.markAsCoreActions({
    async get(ctx: Context, modify?: Modify | null) {
      const result = await this.execute(ctx, (query, trx) => {
        query
          .find(ctx.filteredQuery, this.allowParam)
          .modify(getModify(modify, trx))
        return this.isOneToOne ? query.first() : query
      })
      // This method doesn't always return an array:
      // For RelationControllers where `isOneToOne` is true, it can return
      // `undefined`. Cast to `null` for such cases:
      return result || null
    },

    async delete(ctx: Context, modify?: Modify | null) {
      const count = await this.execute(ctx, async (query, trx) => {
        query
          // Clear the controller's scopes, but keep the ones requested through
          // the `scope` query parameter, applied directly by `find()`:
          .clearWithScope()
          .find(ctx.filteredQuery, this.allowParam)
          .modify(
            (query: QueryBuilder) => this.isOneToOne && query.throwIfNotFound()
          )
          .modify(getModify(modify, trx))
        if (this.isOneToOne && this.unrelate) {
          // Unrelating `belongsTo` relations patches the owner row, so the
          // count is never 0 and `throwIfNotFound()` can't detect an empty
          // relation. Check that the related row exists first:
          await query.clone().first().throwIfNotFound()
        }
        return this.unrelate ? query.unrelate() : query.delete()
      })
      return { count }
    },

    async post(ctx: Context, modify?: Modify | null) {
      const result = this.relate
        ? await this.relateAndFetch(ctx, modify)
        : await this.executeAndFetch('insert', ctx, modify)
      ctx.status = 201 // Created
      if (isObject(result)) {
        // Fill in the route parameters of the controller's url, e.g. the `:id`
        // of the parent model in the url of relation controllers:
        const url = formatRouteUrl(this.url, ctx.params)
        ctx.set('Location', `${url}/${this.getModelId(result)}`)
      }
      return result
    },

    async put(ctx: Context, modify?: Modify | null) {
      this.validateCollectionBody(ctx)
      return this.executeAndFetch('update', ctx, modify)
    },

    async patch(ctx: Context, modify?: Modify | null) {
      this.validateCollectionBody(ctx)
      return this.executeAndFetch('patch', ctx, modify)
    }
  })

  member = this.markAsCoreActions({
    async get(ctx: Context, modify?: Modify | null) {
      return this.fetchMember(ctx, {
        id: ctx.memberId,
        query: ctx.filteredQuery,
        modify
      })
    },

    async delete(ctx: Context, modify?: Modify | null) {
      const count = await this.execute(ctx, (query, trx) =>
        query
          // Clear the controller's scopes, but keep the ones requested through
          // the `scope` query parameter, applied directly by `find()`:
          .clearWithScope()
          .findById(ctx.memberId)
          .find(ctx.filteredQuery, this.allowParam)
          .throwIfNotFound()
          .modify(getModify(modify, trx))
          .modify((query: QueryBuilder) =>
            this.unrelate ? query.unrelate() : query.delete()
          )
      )
      return { count }
    },

    async put(ctx: Context, modify?: Modify | null) {
      return this.executeAndFetchById('update', ctx, modify)
    },

    async patch(ctx: Context, modify?: Modify | null) {
      return this.executeAndFetchById('patch', ctx, modify)
    }
  })
}

// Setting passwords and changing usernames of existing users needs confirmed
// access, the latter as password resets go to them, also in the graphs of other
// models. `models` are `[id, model]` entries of `modelClass`:
async function checkUserChanges(
  ctx: Context,
  modelClass: ModelClass,
  action: string,
  models: [unknown, PlainObject][]
) {
  const users: [ModelClass, unknown, PlainObject][] = []
  const collectUsers = (
    modelClass: ModelClass,
    id: unknown,
    model: PlainObject
  ) => {
    if (id != null && modelClass.definition.options.passwordProperty) {
      users.push([modelClass, id, model])
    }
    for (const { name, relatedModelClass } of Object.values(
      modelClass.getRelations()
    )) {
      for (const related of asArray(model[name]).filter(isObject)) {
        // Nested models without ids are inserted:
        const ids = relatedModelClass
          .getIdPropertyArray()
          .map(property => related[property])
        collectUsers(
          relatedModelClass,
          ids.some(id => id == null) ? null : ids,
          related
        )
      }
    }
  }
  for (const [id, model] of models.filter(([, model]) => isObject(model))) {
    // Relating models with ids updates them:
    collectUsers(modelClass, action !== 'insert' ? id : null, model)
  }
  // Only changes of users of the logged-in user's own model class need the
  // access confirmed, e.g. admins changing admins, not admins changing
  // customers. Without a logged-in user, all of them do:
  const loginClass = ctx.state.user?.constructor
  for (const [modelClass, id, user] of users.filter(
    ([modelClass]) => !loginClass || modelClass === loginClass
  )) {
    const { usernameProperty, passwordProperty } = modelClass.definition.options
    if (user[passwordProperty] !== undefined) {
      checkConfirmedAccess(ctx, loginClass)
    }
    const username = user[usernameProperty]
    if (username !== undefined) {
      const stored = await modelClass.query(ctx.transaction).findById(id)
      if (stored?.[usernameProperty] !== username) {
        checkConfirmedAccess(ctx, loginClass)
      }
    }
  }
}

function lockForUpdate(
  controller: CollectionController,
  builder: QueryBuilder,
  trx?: Knex.Transaction
) {
  if (!trx) {
    throw new ControllerError(
      controller,
      'Using `forUpdate()` without a transaction is invalid'
    )
  }
  builder.forUpdate()
}

function formatRouteUrl(url: string, params: Record<string, string>) {
  // Substitute the route parameters (e.g. `:id`) with the request's values.
  return url.replace(/:(\w+)/g, (match, name) =>
    name in params ? encodeURIComponent(params[name]) : match
  )
}

export function getModify(
  modify: Modify | null | undefined,
  trx?: Knex.Transaction
) {
  return modify
    ? (query: QueryBuilder) => modify(query, trx)
    : null
}
