import { isArray, asArray } from '@ditojs/utils'
import { CollectionController, getModify } from './CollectionController.ts'
import { ControllerError, NotFoundError } from '../errors/index.ts'
import { setupPropertyInheritance } from '../utils/object.ts'
import { getScope } from '../utils/scope.ts'
import type { Execute, Modify } from './CollectionController.ts'
import type { Authorization } from './Controller.ts'
import type { ModelController } from './ModelController.ts'
import type { Model, Relation } from '../models/Model.ts'
import type { QueryBuilder } from '../query/index.ts'
import type { Context, PlainObject } from '../types.ts'

// The values of relation objects that `inheritValues()` resolves:
const inheritableKeys = ['relation', 'member', 'hooks']

export class RelationController extends CollectionController {
  declare parent: ModelController
  declare object: PlainObject
  declare relationInstance: Relation
  declare relationDefinition: PlainObject

  constructor(
    parent: ModelController,
    object: PlainObject,
    relationInstance: Relation,
    relationDefinition: PlainObject
  ) {
    super(parent.app, null)
    if (parent.modelClass !== relationInstance.ownerModelClass) {
      throw new ControllerError(
        parent,
        `Invalid parent controller for relation '${relationInstance.name}'.`
      )
    }
    this.parent = parent
    this.object = object
    this.relationInstance = relationInstance
    this.relationDefinition = relationDefinition
    this.name = relationInstance.name
    this.modelClass = relationInstance.relatedModelClass
    this.isOneToOne = relationInstance.isOneToOne()
    this.relate = !relationDefinition.owner
    this.unrelate = !relationDefinition.owner
    // Inherit parent values:
    this.graph = parent.graph
    this.delta = parent.delta
    this.transacted = parent.transacted
    this.level = parent.level + 1
    if (parent.scope) {
      // Inherit only the graph scopes since it's in its nature to propagate to
      // relations:
      this.scope = asArray(parent.scope).filter(scope => getScope(scope).graph)
    }
    // Copy over all fields in the relation object, except the inheritable
    // values that `inheritValues()` resolves from it:
    for (const key in object) {
      if (!inheritableKeys.includes(key)) {
        this.setProperty(key, object[key])
      }
    }
  }

  // @override
  configure() {
    super.configure()
    this.url = `${this.parent.url}/${this.parent.getPath('member', this.path)}`
  }

  // @override
  inheritValues(type: string) {
    // Since RelationController are mapped to nested `relations` objects in
    // ModelController parents and are never extended directly in the user land
    // code, inheritance works differently here than on the other controllers:
    // ModelController already sets up inheritance for its `relations` object
    // and its entries for each relation from which `object` is retrieved.
    // But the actions per relation still need to have inheritance set up,
    // using the values in its parent controller and potential super-classes,
    // falling back on the definitions in RelationController and its inherited
    // values from ModelController.
    const values = setupPropertyInheritance(
      this.object,
      // On the relation objects, the `collection` actions are stored in a
      // `relation` object, to make sense both for one- and many-relations:
      type === 'collection' ? 'relation' : type,
      // Set up inheritance for RelationController's override of `collection`
      // and `member` objects, and use it as the base for further inheritance.
      // NOTE: Currently they're empty, but they could allow local overrides.
      super.inheritValues(type)
    )
    return values
  }

  // @override
  async handleAuthorization(
    authorization: Authorization,
    ctx: Context,
    member?: Model | null
  ) {
    // Relations are part of their parent member: Accessing them requires its
    // `get` authorization, changing them also its `patch` authorization,
    // unless the relation authorizes the change itself. Asset uploads have no
    // action and always change the relation.
    const { parent } = this
    const parentCtx = parent.getContextWithMemberId(ctx)
    const { get, patch } = parent.member.authorizations
    const { method, authorize } = ctx.action || {}
    await super.handleAuthorization(get, parentCtx)
    if (method !== 'get' && authorize == null) {
      await super.handleAuthorization(patch, parentCtx)
    }
    if (!(await parent.getMember(parentCtx))) {
      throw new NotFoundError()
    }
    return super.handleAuthorization(authorization, ctx, member)
  }

  // @override
  async execute(ctx: Context, execute: Execute) {
    const id = this.parent.getMemberId(ctx)
    return this.parent.execute(ctx, async (parentQuery, trx) => {
      const model = await parentQuery
        .ignoreScope()
        .findById(id)
        .throwIfNotFound()
        // Explicitly only select the ids and the foreign keys for more
        // efficiency. Relating through `belongsTo` relations patches the
        // parent by its ids.
        .select(...this.getParentColumns())
      // This is the same as `ModelController.execute()`, except for the use
      // of `model.$relatedQuery()` instead of `modelClass.query()`:
      const query = model.$relatedQuery(this.relationInstance.name, trx)
      this.setupQuery(query)
      return execute(query, trx)
    })
  }

  getParentColumns() {
    const { ownerModelClass, ownerProp } = this.relationInstance
    return [
      ...new Set([
        ...ownerModelClass.getIdRelationProperty().props,
        ...ownerProp.props
      ])
    ]
  }

  // Returns the references of the models to relate, with the values of the
  // extra columns of many-to-many join tables, e.g. their sort order. Other
  // relations only need the ids.
  getRelateReferences(ctx: Context, ids: unknown[]) {
    const extraProps = (this.relationInstance.joinTableExtras ?? []).map(
      extra => extra.aliasProp
    )
    if (extraProps.length === 0) {
      return ids
    }
    const models = asArray(ctx.request.body)
    return ids.map((id, index) => {
      const reference = this.modelClass.getReference(id)
      for (const prop of extraProps) {
        const value = models[index][prop]
        if (value !== undefined) {
          reference[prop] = value
        }
      }
      return reference
    })
  }

  // @override
  async relateAndFetch(ctx: Context, modify?: Modify | null) {
    return this.execute(ctx, async (query, trx) => {
      // Relate the existing models by their ids, then fetch them through a
      // clone of the related query made before relating, as Objection's
      // `upsertGraph()` rejects relating through `$relatedQuery()`.
      const ids = this.getCollectionIds(ctx)
      const fetchQuery = query.clone()
      const references = this.getRelateReferences(ctx, ids)
      if (query.isPostgreSQL() || query.isMsSQL()) {
        await query.relate(references)
      } else {
        // Objection relates several models at once only on PostgreSQL and SQL
        // Server, so relate them one by one on the other databases:
        for (const reference of references) {
          await query.clone().relate(reference)
        }
      }
      return fetchQuery
        .modify((builder: QueryBuilder) =>
          isArray(ctx.request.body)
            ? builder.findByIds(ids)
            : builder.findById(ids[0])
        )
        .modify(getModify(modify, trx))
    })
  }

  collection = this.markAsCoreActions({})

  member = this.markAsCoreActions({})
}
