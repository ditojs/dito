import { HttpError, type HandlerContext } from '@ditojs/server'
import type { Model } from './models/index.ts'
import { asArray } from '@ditojs/utils'
import { deltaProp } from './graph/records.ts'
import { versionHeader } from './version.ts'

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
