import { HttpError, type HandlerContext } from '@ditojs/server'
import { asArray } from '@ditojs/utils'
import type { Model, Row } from './types.ts'
import { versionHeader } from './version.ts'

// Controllers with `delta = true`, whose model has a version, send the model's
// record graph in the `Dito-Record-Graph` header: for graph controllers the
// relations that it holds, like `{ editions: { printings: {} } }`, else `{}`.
// Forms then patch only their delta, a body with `'#delta': true` at its root.
// Its lists of records hold only the rows that changed, and removed rows are
// `{ id, '#removed': true }`.
export const recordGraphHeader = 'Dito-Record-Graph'
export const deltaProp = '#delta'
export const removedProp = '#removed'

type RelationGraph = { [name: string]: RelationGraph }

export function checkDelta(
  { data, req }: HandlerContext,
  takesDelta: boolean
) {
  const delta = data?.[deltaProp]
  if (delta !== undefined) {
    if (!takesDelta || delta !== true) {
      throw new HttpError(
        400,
        `Unsupported graph control property '${deltaProp}'.`
      )
    } else if (!req.header(versionHeader)) {
      // Deltas only apply to the record they were taken from:
      throw new HttpError(
        428,
        `Deltas require the version of the record in '${versionHeader}'.`
      )
    }
  }
}

export function getRelationGraph(
  model: Model,
  records: Row | Row[] | null,
  graph: RelationGraph = {}
) {
  for (const record of asArray(records ?? [])) {
    for (const [name, relation] of Object.entries(model.relations)) {
      if (record[name]) {
        graph[name] = getRelationGraph(
          relation.model,
          record[name],
          graph[name]
        )
      }
    }
  }
  return graph
}

export function createControlPropError(
  prop: string,
  path: (string | number)[] = []
) {
  return new HttpError(
    400,
    `Unsupported graph control property '${prop}'${
      path.length > 0 ? ` at '${path.join('/')}'` : ''
    }.`
  )
}
