import { HttpError, type HandlerContext } from '@ditojs/next'
import type { Model } from '@ditojs/server'
import { asArray } from '@ditojs/utils'
import { versionHeader } from './version.ts'

// Controllers with `delta`, whose model has a version, send the relations that
// a record holds in this header, like `{ chapters: { pages: {} } }`. Forms then
// patch only their changes, in a body with `'#delta': true` at its root.
export const recordGraphHeader = 'Dito-Record-Graph'
export const deltaProp = '#delta'

type RelationGraph = { [name: string]: RelationGraph }

export function checkDelta({ body, c }: HandlerContext, takesDelta: boolean) {
  const delta = body?.[deltaProp]
  if (delta !== undefined) {
    if (!takesDelta || delta !== true) {
      throw new HttpError(
        400,
        `Unsupported graph control property '${deltaProp}'.`
      )
    } else if (!c.req.header(versionHeader)) {
      // Deltas only apply to the record they were taken from:
      throw new HttpError(
        428,
        `Deltas require the version of the record in '${versionHeader}'.`
      )
    }
  }
}

export function getRelationGraph(
  records: Record<string, any> | Record<string, any>[] | null,
  graph: RelationGraph = {}
) {
  for (const record of asArray(records ?? [])) {
    const model = record.constructor as typeof Model
    for (const name of Object.keys(model.getRelations())) {
      if (record[name]) {
        graph[name] = getRelationGraph(record[name], graph[name])
      }
    }
  }
  return graph
}
