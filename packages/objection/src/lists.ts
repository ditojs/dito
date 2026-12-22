import type { Handler } from '@ditojs/server'
import {
  defineListAction as defineServerListAction,
  type ListOptions as ServerListOptions,
  type RecordOptions as ServerRecordOptions
} from '@ditojs/server/internal'
import type { ModelVariables } from './defineModelController.ts'
import type { Find } from './shapes.ts'

export type RecordOptions = ServerRecordOptions<Find>
export type ListOptions = ServerListOptions<Find>

// Declare an action that lists the records of its controller, with its own
// `find` within what the controller finds, and its own `maxRows`:
export function defineListAction(
  options?: ListOptions
): Handler<Record<string, any>, any, ModelVariables> {
  return defineServerListAction<Find, ModelVariables>(options)
}
