import { isFunction, isString } from '@ditojs/utils'
import type { RequestContext } from '../types.ts'

export interface BaseShape {
  where?: any
  // Row-source query (as in Drizzle), not a query-builder modifier callback:
  query?: any
}

export type FindShape<Shape> =
  | Shape
  | string
  | ((context: RequestContext) => Shape | string)

export function resolveShape<Shape>(
  modelName: string,
  shapes: Record<string, Shape | (() => Shape)> | undefined,
  shape: Shape | string
): Shape {
  if (isString(shape)) {
    if (!shapes || !Object.hasOwn(shapes, shape)) {
      throw new Error(`Unknown shape of the model '${modelName}': '${shape}'.`)
    }
    const named = shapes[shape]
    return isFunction(named) ? named() : named
  }
  return shape
}

export function resolveFind<Shape>(
  modelName: string,
  shapes: Record<string, Shape | (() => Shape)> | undefined,
  find: FindShape<Shape> | undefined,
  context: RequestContext
): Shape | undefined {
  if (find !== undefined) {
    return resolveShape(
      modelName,
      shapes,
      isFunction(find) ? find(context) : find
    )
  }
}

export function hasFilter(shape?: BaseShape): boolean {
  return !!(shape?.where || shape?.query)
}

// Keep `first`'s `where` (ANDed with `second.where`) and `first.query` when
// `second` doesn't supply its own `query`, taking all other shape options from
// `second`:
export function mergeShapes<Shape extends BaseShape>(
  first: Shape = {} as Shape,
  second?: Shape
): Shape {
  if (!second) return first
  if (!first.where && !first.query) return second
  const where =
    first.where && second.where
      ? { AND: [first.where, second.where] }
      : (second.where ?? first.where)
  const query = second.query ?? first.query
  return {
    ...second,
    ...(where && { where }),
    ...(query && { query })
  }
}
