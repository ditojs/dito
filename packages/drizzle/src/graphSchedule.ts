import { equals } from '@ditojs/utils'
import { HttpError } from '@ditojs/server'
import type { Model, Row } from './types.ts'

export interface KeyBinding {
  target: GraphNode
  // The column on the dependent node that receives the key:
  from: string
  // The column on `target` whose value is copied:
  to: string
  // Whether this binding came from a `#ref` relation (as opposed to a
  // structural parent/child edge):
  isRef: boolean
  // Whether the receiving column (`from`) allows NULL:
  nullable: boolean
}

export interface GraphNode {
  model: Model
  stored: Row | undefined
  body: Row
  // Static column values known before executing dependencies:
  staticValues: Row
  // Dynamic keys filled from other nodes in the graph:
  bindings: KeyBinding[]
  // Populated once the node is written (or kept unchanged):
  row?: Row
}

export interface GraphScheduleResult {
  levels: GraphNode[][]
  deferred: Map<GraphNode, KeyBinding[]>
}

// Group graph writes into dependency levels, mirroring Objection's
// `GraphSchedule` (`_planLevels`, `breakCycle`, `_canDefer`):
// - Nodes wait for any insert node whose key they store, and for any update
//   node that changes a key column they read.
// - Cycles are broken by deferring one nullable `#ref` key on an insert node,
//   patched in after all levels complete.
// - Unbreakable cycles (e.g. NOT NULL `#ref` cycles) throw HTTP 400 before any
//   database write occurs.
export function scheduleGraphWrites(nodes: GraphNode[]): GraphScheduleResult {
  const nodeSet = new Set(nodes)
  const handled = new Set<GraphNode>()
  const deferredSet = new Set<KeyBinding>()
  const deferred = new Map<GraphNode, KeyBinding[]>()
  const levels: GraphNode[][] = []

  const waitsForTarget = (binding: KeyBinding): boolean => {
    const { target, to } = binding
    if (!nodeSet.has(target)) return false
    if (!target.stored) return true
    if (target.bindings.some(targetBinding => targetBinding.from === to)) {
      return true
    }
    return (
      to in target.staticValues &&
      !equals(target.staticValues[to], target.stored[to])
    )
  }

  const getPendingBindings = (node: GraphNode) =>
    node.bindings.filter(
      binding => (
        !deferredSet.has(binding) &&
        !handled.has(binding.target) &&
        waitsForTarget(binding)
      )
    )

  // Return true if `node` transitively waits for `blockingNode`:
  const isBlockedBy = (
    node: GraphNode,
    blockingNode: GraphNode,
    visited = new Set<GraphNode>()
  ): boolean => {
    if (node === blockingNode) return true
    if (visited.has(node)) return false
    visited.add(node)
    return getPendingBindings(node).some(binding =>
      isBlockedBy(binding.target, blockingNode, visited)
    )
  }

  // Only nullable `#ref` keys between inserted nodes can be deferred to break
  // a cycle, matching Objection's `_canDefer()` plus Drizzle's `notNull` check:
  const canDefer = (binding: KeyBinding, node: GraphNode) => (
    binding.isRef && binding.nullable && !node.stored && !binding.target.stored
  )

  const breakCycle = (): boolean => {
    for (const node of nodes) {
      if (handled.has(node)) continue
      for (const binding of getPendingBindings(node)) {
        if (canDefer(binding, node) && isBlockedBy(binding.target, node)) {
          deferredSet.add(binding)
          const list = deferred.get(node)
          if (list) {
            list.push(binding)
          } else {
            deferred.set(node, [binding])
          }
          return true
        }
      }
    }
    return false
  }

  const isReady = (node: GraphNode) => (
    !handled.has(node) && getPendingBindings(node).length === 0
  )

  while (handled.size < nodes.length) {
    const level = nodes.filter(isReady)
    if (level.length > 0) {
      levels.push(level)
      for (const node of level) {
        handled.add(node)
      }
    } else if (!breakCycle()) {
      throw new HttpError(400, 'The graph contains cyclic references.')
    }
  }

  return { levels, deferred }
}
