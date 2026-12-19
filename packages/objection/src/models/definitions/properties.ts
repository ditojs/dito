import { isFunction } from '@ditojs/utils'
import { mergeReversed } from '../../utils/object.ts'
import type { ModelClass, Relation } from '../Model.ts'
import type { SchemaObject } from '../../types.ts'

export default function properties(this: ModelClass, values: SchemaObject[]) {
  const properties = mergeReversed(values)
  // Include auto-generated 'id' properties for models and relations.
  const addIdProperty = (name: string, schema: SchemaObject) => {
    if (!(name in properties)) {
      properties[name] = {
        type: 'integer',
        ...schema
      }
    }
  }

  for (const name of this.getIdPropertyArray()) {
    addIdProperty(name, {
      primary: true
    })
  }

  const addRelationProperties = (
    relation: Relation,
    propName: 'ownerProp' | 'relatedProp'
  ) => {
    const modelClass = relation.ownerModelClass
    const { nullable } = modelClass.definition.relations[relation.name]
    for (const property of relation[propName].props) {
      addIdProperty(property, {
        unsigned: true,
        foreign: true,
        index: true,
        ...(nullable && { nullable })
      })
    }
  }

  for (const relation of Object.values(this.getRelations())) {
    addRelationProperties(relation, 'ownerProp')
  }

  for (const relation of this.getRelatedRelations()) {
    addRelationProperties(relation, 'relatedProp')
  }

  // Support Objection's #id and #ref references on all models:
  properties[this.uidProp] = {
    type: 'string'
  }
  properties[this.uidRefProp] = {
    type: 'string'
  }

  // Convert root-level short-forms, for easier properties handling in
  // attributes and idColumn() & co:
  // - `name: type` to `name: { type }`
  // - `name: [...items]` to `name: { type: 'array', items }
  const ids: [string, SchemaObject][] = []
  const rest: [string, SchemaObject][] = []
  for (const [name, value] of Object.entries(properties)) {
    // Functions return the schemas of properties, as inside schemas:
    const property: SchemaObject = isFunction(value) ? value() : value
    // Also sort properties by kind: primary id > foreign id > rest:
    const entry: [string, SchemaObject] = [name, property]
    if (property.primary) {
      ids.unshift(entry)
    } else if (property.foreign) {
      ids.push(entry)
    } else {
      rest.push(entry)
    }
  }
  // Finally recompile a new properties object out of the sorted properties.
  return [...ids, ...rest].reduce((merged: SchemaObject, [name, property]) => {
    merged[name] = property
    return merged
  }, {})
}
