import { asArray, isArray, isObject } from '@ditojs/utils'
import {
  bodyValidation,
  createValidationError,
  type ValidationIssue
} from '../errors.ts'

// Whether saves also store the related records in their data. `related` names
// the relations whose records they create or change without owning them, as
// paths such as `'sets.cuts'`.
export type GraphSetting = boolean | { related: string[] }

export interface GraphRelation<Model> {
  name: string
  model: Model
  owned: boolean
  // Whether the related records hold the key, so that linking changes them:
  changesRelated: boolean
  // Whether a value links a record instead of creating one. Not asked for
  // relations that change the related records:
  isLink: (value: unknown) => boolean
  // Whether the adapter can't save the relation, so that naming it throws:
  unsupported?: boolean
}

type GetGraphRelations<Model> = (model: Model) => GraphRelation<Model>[]

export function getRelatedPaths(graph: GraphSetting | undefined): string[] {
  return isObject(graph) ? graph.related : []
}

export function checkRelatedPaths<Model>(
  model: Model,
  relatedPaths: string[],
  controllerPath: string | undefined,
  getRelations: GetGraphRelations<Model>
) {
  for (const path of relatedPaths) {
    const fail = (kind: string, reason = ''): never => {
      throw new Error(
        `${kind} relation in \`graph.related\` of '${controllerPath}': ` +
        `'${path}'${reason}.`
      )
    }
    let relation: GraphRelation<Model> | undefined
    for (const name of path.split('.')) {
      relation = getRelations(relation?.model ?? model).find(
        relation => relation.name === name
      )
      if (!relation) return fail('Unknown')
    }
    if (relation!.owned) {
      fail('Invalid', ' is owned and needs no name')
    } else if (relation!.unsupported) {
      fail('Unsupported', ' holds a single record that refers to its parent')
    }
  }
}

// Records are saved with those that they own, and with links that only change
// themselves or a join table. Refuse other relations that aren't named.
export function checkGraph<Model>(
  model: Model,
  data: Record<string, any>,
  relatedPaths: string[],
  getRelations: GetGraphRelations<Model>
) {
  const issues: ValidationIssue[] = []
  const checkRecord = (
    model: Model,
    record: Record<string, any>,
    dataPath: PropertyKey[],
    names: string[]
  ) => {
    for (const relation of getRelations(model)) {
      const { name, owned, changesRelated, isLink, unsupported } = relation
      const value = Object.hasOwn(record, name) ? record[name] : undefined
      if (value !== undefined) {
        const path = [...dataPath, name]
        const relationNames = [...names, name]
        const relationPath = relationNames.join('.')
        const values = value === null ? [] : asArray(value)
        if (owned || relatedPaths.includes(relationPath)) {
          for (const [index, related] of values.entries()) {
            // The data of linked records isn't saved:
            if (
              isObject(related) &&
              (owned || changesRelated || !isLink(related))
            ) {
              checkRecord(
                relation.model,
                related,
                isArray(value) ? [...path, index] : path,
                relationNames
              )
            }
          }
        } else if (changesRelated || !values.every(isLink)) {
          issues.push({
            message: unsupported
              ? `can't be saved with its parent`
              : `can't be saved unless \`graph.related\` of the controller ` +
                `names '${relationPath}'`,
            code: 'graph',
            path
          })
        }
      }
    }
  }

  checkRecord(model, data, [], [])
  if (issues.length > 0) {
    throw createValidationError(issues, bodyValidation)
  }
}
