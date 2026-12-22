import { asArray, isString } from '@ditojs/utils'
import { HttpError } from '../errors.ts'
import type { HandlerContext } from '../types.ts'
import { versionHeader } from './version.ts'

export const recordGraphHeader = 'Dito-Record-Graph'
export const deltaProp = '#delta'
export const removedProp = '#removed'

export type RelationGraph = { [name: string]: RelationGraph }

// Check the `#delta` control property of a write before its handler runs.
export function checkDelta(
  { data, req }: Pick<HandlerContext, 'data' | 'req'>,
  takesDelta: boolean
) {
  const delta = data?.[deltaProp]
  if (delta !== undefined) {
    if (!takesDelta || delta !== true) {
      throw createControlPropError(deltaProp)
    }
    if (!req.header(versionHeader)) {
      throw new HttpError(
        428,
        `Deltas require the version of the record in '${versionHeader}'.`
      )
    }
  }
}

// Collect the loaded relation tree of records so forms know which relations
// were loaded and can send deltas for them.
export function getRelationGraph<Model = undefined>(
  records: unknown,
  getRelations: (
    record: Record<string, any>,
    model: Model
  ) => Iterable<string | [string, Model]>,
  model?: Model,
  graph: RelationGraph = {}
): RelationGraph {
  for (const record of asArray(records ?? [])) {
    if (record && typeof record === 'object') {
      for (const entry of getRelations(
        record as Record<string, any>,
        model as Model
      )) {
        const [name, relatedModel] = isString(entry) ? [entry] : entry
        const related = (record as Record<string, any>)[name]
        if (related) {
          getRelationGraph(
            related,
            getRelations,
            relatedModel,
            (graph[name] ||= {})
          )
        }
      }
    }
  }
  return graph
}

export function createControlPropError(
  prop: string,
  path: (string | number)[] = []
) {
  const location = path.length > 0 ? ` at '${path.join('/')}'` : ''
  return new HttpError(
    400,
    `Unsupported graph control property '${prop}'${location}.`
  )
}
