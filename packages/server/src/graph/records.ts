import { modelGraphToExpression } from './expression.ts'
import { createControlPropError } from './graph.ts'
import type { Model } from '../models/Model.ts'
import type { Context, OrArrayOf, PlainObject } from '../types.ts'

// Controllers with `delta = true`, whose model has a version, send the model's
// record graph in the `Dito-Record-Graph` header: for graph controllers the
// relations that it holds, like `{ chapters: { pages: {} } }`, else `{}`. Forms
// then patch only their delta, a body with `'#delta': true` at its root. Its
// lists of records hold only the rows that changed, and removed rows are
// `{ id, '#removed': true }`.
export const recordGraphHeader = 'Dito-Record-Graph'
export const deltaProp = '#delta'
export const removedProp = '#removed'

export function setRecordGraph(ctx: Context, model: OrArrayOf<Model> | null) {
  ctx.set(
    recordGraphHeader,
    JSON.stringify(modelGraphToExpression(model) ?? {})
  )
}

export function isDelta(body: PlainObject | undefined) {
  return body?.[deltaProp] !== undefined
}

// Only the member `patch` action of controllers that take deltas reads them,
// with `'#delta': true`:
export function rejectDelta() {
  throw createControlPropError(deltaProp)
}
