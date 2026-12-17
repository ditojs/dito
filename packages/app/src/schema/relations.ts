import {
  Relation,
  BelongsToOneRelation,
  HasOneRelation,
  HasOneThroughRelation,
  HasManyRelation,
  ManyToManyRelation
} from 'objection'
import {
  isObject,
  isArray,
  isString,
  isFunction,
  asArray,
  capitalize,
  camelize
} from '@ditojs/utils'
import { RelationError } from '../errors/index.ts'
import type { RelationType } from 'objection'
import type { ModelClass } from '../models/Model.ts'
import type { QueryBuilder } from '../query/QueryBuilder.ts'
import type { PlainObject, SchemaObject, OrArrayOf } from '../types.ts'

// objection's relation classes, which its types only declare on `Model`:
/** @internal */
declare module 'objection' {
  export const Relation: RelationType
  export const BelongsToOneRelation: BelongsToOneRelationType
  export const HasOneRelation: HasOneRelationType
  export const HasOneThroughRelation: HasOneThroughRelationType
  export const HasManyRelation: HasManyRelationType
  export const ManyToManyRelation: ManyToManyRelationType
}

type Models = Record<string, ModelClass>

const relationLookup: Record<string, RelationType> = {
  // one:
  belongsTo: BelongsToOneRelation,
  hasOne: HasOneRelation,
  hasOneThrough: HasOneThroughRelation,
  // many:
  hasMany: HasManyRelation,
  manyToMany: ManyToManyRelation
}

const relationClasses: Record<string, RelationType> = {
  BelongsToOneRelation,
  HasOneRelation,
  HasOneThroughRelation,
  HasManyRelation,
  ManyToManyRelation
}

const throughRelationClasses: Record<string, RelationType> = {
  ManyToManyRelation,
  HasOneThroughRelation
}

class ModelReference {
  declare modelName: string | null
  declare modelClass: ModelClass | null
  declare propertyNames: string[]

  constructor(
    reference: OrArrayOf<string>,
    models: Models,
    allowUnknown = false
  ) {
    this.modelName = null
    this.modelClass = null
    this.propertyNames = []
    // Parse and validate model key references
    for (const ref of asArray(reference)) {
      const [modelName, propertyName] = ref?.split('.') || []
      const modelClass = models[modelName]
      if (!modelClass && !allowUnknown) {
        throw new RelationError(
          `Unknown model reference: ${ref}`
        )
      }
      if (!this.modelName) {
        this.modelName = modelName
        this.modelClass = modelClass
      } else if (this.modelName !== modelName) {
        throw new RelationError(
          `Composite keys need to be defined on the same table: ${ref}`
        )
      }
      this.propertyNames.push(propertyName)
    }
  }

  asValue(properties: string[]) {
    // Unpack the reference array if it doesn't contain multiple properties.
    return properties.length > 1 ? properties : properties[0]
  }

  toValue() {
    return this.asValue(
      this.propertyNames.map(
        propName => `${this.modelName}.${propName}`
      )
    )
  }

  toString() {
    const value = this.toValue()
    return isArray(value) ? `[${value.join(', ')}]` : value
  }

  buildThrough(toRef: ModelReference, inverse: boolean) {
    // Auto-generate the `through` setting based on simple conventions:
    // - The camelized through table is called: `${fromName}${toName}`
    // - The `through.from` property is called:
    //   `${fromModelName)${capitalize(fromProp)}`
    // - The `through.to` property is called:
    //   `${toModelName)${capitalize(toProp)}`
    // NOTE: Due to the use of knexSnakeCaseMappers(), there is no need to
    // generate actual table-names here.
    // References name at least one model property:
    const fromName = this.modelName!
    const fromProperties = this.propertyNames
    const toName = toRef.modelName!
    const toProperties = toRef.propertyNames
    if (fromProperties.length !== toProperties.length) {
      throw new RelationError(
        'Unable to create through join for ' +
        `composite keys from '${this}' to '${toRef}'`
      )
    }
    const from: string[] = []
    const to: string[] = []
    for (let i = 0; i < fromProperties.length; i++) {
      const fromProperty = fromProperties[i]
      const toProperty = toProperties[i]
      if (fromProperty && toProperty) {
        const throughName = `${fromName}${toName}`
        const throughFrom = getThroughPropertyName(fromName, fromProperty)
        const throughTo = getThroughPropertyName(toName, toProperty)
        from.push(`${throughName}.${throughFrom}`)
        to.push(`${throughName}.${throughTo}`)
      } else {
        throw new RelationError(
          `Unable to create through join from '${this}' to '${to}'`
        )
      }
    }
    return {
      from: this.asValue(inverse ? to : from),
      to: this.asValue(inverse ? from : to)
    }
  }
}

// The columns of generated join tables, also in `db:create_migration`:
export function getThroughPropertyName(modelName: string, property: string) {
  return `${modelName[0].toLowerCase()}${modelName.slice(1)}${
    capitalize(property)
  }`
}

export function getRelationClass(relation: string | RelationType) {
  return isString(relation)
    ? relationLookup[camelize(relation)] || relationClasses[relation]
    : Relation.isPrototypeOf(relation)
      ? relation
      : null
}

export function isThroughRelationClass(relationClass: RelationType) {
  return throughRelationClasses[relationClass.name]
}

export function convertRelation(schema: PlainObject, models: Models) {
  let {
    relation,
    // Dito.js-style relation description:
    modelClass,
    from,
    to,
    through,
    inverse,
    modify,
    scope,
    filter,
    // Objection.js-style relation description (`modify` is shared)
    join,
    // Pluck Dito.js-related properties that should not end up in `rest`:
    nullable,
    owner,
    ...rest
  } = schema || {}
  const relationClass = getRelationClass(relation)
  if (!relationClass) {
    throw new RelationError(`Unrecognized relation: ${relation}`)
  } else if (join && !isString(relation)) {
    // Original Objection.js-style relation, just pass through
    return schema
  } else {
    // Dito.js-style relation, e.g.:
    // {
    //   relation: 'hasMany',
    //   from: 'FromModel.primaryKeyPropertyName',
    //   to: 'ToModel.foreignKeyPropertyName',
    //   scope: 'latest'
    // }
    from = new ModelReference(from, models, false)
    to = new ModelReference(to, models, false)
    if (isThroughRelationClass(relationClass)) {
      if (!through) {
        // Auto-generate the through settings, see buildThrough():
        through = inverse
          ? to.buildThrough(from, true)
          : from.buildThrough(to, false)
      } else if (through.from && through.to) {
        // `through.from` and `through.to` need special processing, where they
        // can either be model references or table references, and if they
        // reference models, they should be converted to table references and
        // the model should be extracted automatically.
        const throughFrom = new ModelReference(through.from, models, true)
        const throughTo = new ModelReference(through.to, models, true)
        if (throughFrom.modelClass || throughTo.modelClass) {
          if (throughFrom.modelClass === throughTo.modelClass) {
            through.modelClass = throughTo.modelClass
            through.from = throughFrom.toValue()
            through.to = throughTo.toValue()
          } else {
            throw new RelationError(
              'Both sides of the `through` definition ' +
              'need to be on the same join model'
            )
          }
        } else {
          // Assume the references are to a join table, and use the settings
          // unmodified.
        }
      } else {
        throw new RelationError(
          'The relation needs a `through.from` and ' + '`through.to` definition'
        )
      }
    } else if (through) {
      throw new RelationError('Unsupported through join definition')
    }
    // Combine `modify` and `filter` when `filter` is a function (Objection.js
    // backward-compatible style). Otherwise, handle `filter` as a Dito.js-style
    // filter name/array below.
    if (isFunction(filter)) {
      modify ||= filter
      filter = null
    }
    if (isObject(modify)) {
      // Convert a find-filter object to a filter function, same as in the
      // handling of definition.scopes, see Model.js
      const findFilter = modify
      modify = (query: QueryBuilder) => query.find(findFilter)
    }
    if (scope) {
      // Create a new modify function that merges scope and modify:
      const origModify = modify
      modify = (query: QueryBuilder) => {
        query.applyScope(
          ...asArray(scope),
          // Pass `false` for `checkAllowedScopes`, to always allow scopes
          // that are defined on relations to be applied.
          false
        )
        if (origModify) {
          query.modify(origModify)
        }
      }
    }
    if (filter) {
      // Create a new modify function that merges filter and modify:
      const origModify = modify
      modify = (query: QueryBuilder) => {
        query.applyFilter(filter)
        if (origModify) {
          query.modify(origModify)
        }
      }
    }
    if (isString(modelClass)) {
      const modelName = modelClass
      // `isString()` also admits `String` objects, which definitions don't use:
      modelClass = models[modelName as string]
      if (!modelClass) {
        throw new RelationError(
          `Unknown model class: ${modelName}`
        )
      }
    }
    return {
      relation: relationClass,
      modelClass: modelClass ?? to.modelClass,
      join: {
        from: from.toValue(),
        to: to.toValue(),
        ...(through && { through })
      },
      ...(modify && { modify }),
      ...rest
    }
  }
}

export function convertRelations(
  ownerModelClass: ModelClass,
  relations: PlainObject,
  models: Models
) {
  const converted: PlainObject = {}
  for (const [name, relation] of Object.entries(relations)) {
    try {
      converted[name] = convertRelation(relation, models)
    } catch (err: any) {
      // Thrown values may be errors or not:
      throw new RelationError(
        `${ownerModelClass.name}.relations.${name}: ${err.message || err}`
      )
    }
  }
  return converted
}

/**
 * Adds JSON schema properties for each of the modelClass' relations.
 */
export function addRelationSchemas(
  modelClass: ModelClass,
  properties: SchemaObject
) {
  for (const relationInstance of Object.values(modelClass.getRelations())) {
    const { name, ownerModelClass, relatedModelClass } = relationInstance
    const relationDefinition = ownerModelClass.definition.relations[name]
    const isOneToOne = relationInstance.isOneToOne()
    const { owner } = relationDefinition
    const $ref = relatedModelClass.name
    const anyOf: SchemaObject[] = []
    if (isOneToOne) {
      // Allow null-value on one-to-one relations
      anyOf.push({ type: 'null' })
    }
    if (!owner) {
      // Allow reference objects for relations that don't own their data.
      anyOf.push({ relate: $ref })
    }
    // Validate everything else as the model itself, in `else` and not in
    // `anyOf`, where Ajv doesn't apply the model's defaults:
    const items =
      anyOf.length > 0
        ? {
            if: anyOf.length > 1 ? { anyOf } : anyOf[0],
            else: { $ref }
          }
        : { $ref }
    properties[name] = isOneToOne
      ? items
      : {
          type: 'array',
          items
        }
  }
  return properties
}
