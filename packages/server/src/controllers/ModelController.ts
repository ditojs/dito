import pluralize from 'pluralize'
import { isObject, camelize } from '@ditojs/utils'
import { CollectionController } from './CollectionController.ts'
import { RelationController } from './RelationController.ts'
import { ControllerError } from '../errors/index.ts'
import { setupPropertyInheritance } from '../utils/object.ts'
import type { Execute } from './CollectionController.ts'
import type { Context, PlainObject } from '../types.ts'

export class ModelController extends CollectionController {
  // @override
  configure() {
    super.configure()
    // Resolve the model class after `super.configure()`, which sets `name`.
    this.modelClass ||= this.resolveModelClass()
    if (!this.modelClass) {
      throw new ControllerError(
        this,
        'Unable to resolve the model class, provide `modelClass` or ' +
        'override `resolveModelClass()`.'
      )
    }
  }

  // Resolves the model class by the singularized controller name, as a
  // fallback when no `modelClass` is provided.
  // @overridable
  resolveModelClass() {
    return this.app.getModel(camelize(pluralize.singular(this.name), true))
  }

  setup() {
    // Relations require the authorization of their parent member's `get` and
    // `patch` actions, also where `allow` doesn't route them, so process them
    // before `setupActions()` replaces `member` with the routed handlers:
    const memberActions = this.inheritValues('member')
    const { authorize } = this.processValues(memberActions)
    const authorizations = Object.fromEntries(
      ['get', 'patch'].map(name => [
        name,
        // Model controllers always have member actions:
        this.processAuthorize(authorize![name])
      ])
    )
    super.setup()
    this.member.authorizations = authorizations
    this.setProperty('relations', this.setupRelations())
  }

  setupRelations() {
    // Inherit `relations` from the controller and / or its sub-classes,
    // then build inheritance chains for each relation object through
    // `setupPropertyInheritance()`, before creating the relation controllers,
    // which then carry on with setting up inheritance for their actions.
    const relations = this.inheritValues('relations')
    for (const name in relations) {
      const relation = setupPropertyInheritance(relations, name)
      if (isObject(relation)) {
        relations[name] = this.setupRelation(relation, name)
      } else {
        throw new ControllerError(this, `Invalid relation '${name}'.`)
      }
    }
    return relations
  }

  setupRelation(object: PlainObject, name: string) {
    const relationInstance = this.modelClass.getRelations()[name]
    const relationDefinition = this.modelClass.definition.relations[name]
    if (!relationInstance || !relationDefinition) {
      throw new ControllerError(this, `Relation '${name}' not found.`)
    }
    const relation = new RelationController(
      this,
      object,
      relationInstance,
      relationDefinition
    )
    // RelationController instances are not registered with the app, but are
    // managed by their parent controller instead.
    relation.configure()
    relation.setup()
    return relation
  }

  // @override
  async execute(ctx: Context, execute: Execute) {
    const trx = ctx.transaction
    const query = this.modelClass.query(trx)
    this.setupQuery(query)
    return execute(query, trx)
  }
}
