import { QueryBuilder } from '../query/index.ts'
import type * as objection from 'objection'
import type { Model, ModelClass, Relation } from './Model.ts'
import type { OrArrayOf, PlainObject } from '../types.ts'

export default class RelationAccessor {
  static {
    // Expose a selection of QueryBuilder methods as instance methods on
    // relations.
    QueryBuilder.mixin(this.prototype)
  }

  declare relation: Relation
  declare name: string
  declare modelClass: ModelClass | null
  declare model: Model | null

  constructor(
    relation: Relation,
    modelClass: ModelClass | null,
    model: Model | null
  ) {
    this.relation = relation
    this.name = relation.name
    this.modelClass = modelClass
    this.model = model
  }

  query(trx?: objection.TransactionOrKnex) {
    return this.modelClass
      ? this.modelClass.relatedQuery(this.name, trx)
      : this.model!.$relatedQuery(this.name, trx)
  }

  // The models to load the relation for and the options, or only the options
  // when the relation is loaded for the model:
  load(arg0: OrArrayOf<PlainObject>, ...args: [options?: PlainObject]) {
    return this.modelClass
      ? this.modelClass.fetchGraph(arg0, this.name, ...args)
      : this.model!.$fetchGraph(this.name, arg0 as PlainObject, ...(args as []))
  }

  /**
   * Accessor to provide simplified access to the implicitly generated join
   * model class, handling the passing on of  the knex instance, as well as
   * the application of `QueryBuilder.mixin()`.
   */
  get joinModelClass() {
    const { joinModelClass } = this.relation
    // Result is already cached per knex by `this.relation.joinModelClass()`,
    // so all that's left to do is apply `QueryBuilder.mixin()`,
    // if there is no `joinModelClass.where()` yet:
    if (joinModelClass && !('where' in joinModelClass)) {
      QueryBuilder.mixin(joinModelClass)
    }
    return joinModelClass
  }
}
