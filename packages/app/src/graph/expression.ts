import { isObject, asArray } from '@ditojs/utils'
import type { Model } from '../models/Model.ts'
import type { OrArrayOf, PlainObject } from '../types.ts'

type ExpressionPathEntry = {
  relation: string
  alias: string | undefined
  modify: string[]
}
type ExpressionPath = ExpressionPathEntry[]

export function collectExpressionPaths(expr: PlainObject) {
  const paths: ExpressionPath[] = []
  for (const key of Object.keys(expr)) {
    const child = expr[key]
    if (isObject(child)) {
      // `isObject()` leaves the values of the expression unknown:
      const relation = (child.$relation as string) || key
      const alias = relation !== key ? key : undefined
      const modify = child.$modify as string[]
      const entry = { relation, alias, modify }
      const subPaths = collectExpressionPaths(child)
      if (subPaths.length > 0) {
        // The child has itself children.
        for (const subPath of subPaths) {
          paths.push([entry, ...subPath])
        }
      } else {
        // The child is a leaf.
        paths.push([entry])
      }
    }
  }
  return paths
}

export function expressionPathToString(path: ExpressionPath, start = 0) {
  return (start ? path.slice(start) : path)
    .map(({ relation, alias, modify }) => {
      const expr =
        modify.length > 0 ? `${relation}(${modify.join(', ')})` : relation
      return alias ? `${expr} as ${alias}` : expr
    })
    .join('.')
}

export function modelGraphToExpression(
  modelGraph: OrArrayOf<Model> | null | undefined,
  expr?: PlainObject
): PlainObject | undefined {
  if (modelGraph) {
    expr ||= {}
    for (const model of asArray(modelGraph)) {
      if (model) {
        const relations = model.constructor.getRelations()
        for (const { name } of Object.values(relations)) {
          if (model.hasOwnProperty(name)) {
            expr[name] = modelGraphToExpression(model[name], expr[name])
          }
        }
      }
    }
  }
  return expr
}
