import { and, eq, inArray, or } from 'drizzle-orm'
import { equals, isPlainObject } from '@ditojs/utils'
import { HttpError } from '@ditojs/server'
import { removedProp } from '@ditojs/server/internal'
import type { GraphNode, KeyBinding } from './graphSchedule.ts'
import { createNotFoundError } from './model.ts'
import { buildWhere } from './shapes.ts'
import type { DrizzleDb, Model, ModelRelation, Row } from './types.ts'

export interface PlanContext {
  tx: DrizzleDb
  graph: boolean
  delta: boolean
  fromClient: boolean
  insertRelated: boolean
}

interface PendingRef {
  node: GraphNode
  relation: ModelRelation
  ref: string
}

export interface PlannedLinkItem {
  targetNode?: GraphNode
  targetRef?: string
  targetKey?: unknown
  extras: Row
}

export interface PlannedLinkChange {
  parentNode: GraphNode
  relation: ModelRelation
  stored: Row[]
  deltaRemovedKeys: unknown[]
  items: PlannedLinkItem[]
}

export interface GraphPlan {
  rootNode: GraphNode
  nodes: GraphNode[]
  // Child-FK owned rows deleted before inserts so unique constraints are freed:
  deletedRows: { model: Model; stored: Row }[]
  // Non-owned many rows unrelated before inserts:
  unrelatedRows: { model: Model; stored: Row; foreignKey: string }[]
  // Replaced/nulled parent-FK owned-one rows deleted after parent FK updates:
  orphanParentFkOwnedOnes: { model: Model; stored: Row }[]
  linkChanges: PlannedLinkChange[]
}

interface PlanState extends Omit<GraphPlan, 'rootNode'> {
  nodesByRefId: Map<string, GraphNode>
  pendingRefs: PendingRef[]
}

// Walk the validated graph once to collect all insert/update nodes, removals,
// unrelates, link changes, and key bindings (including resolved `#ref` edges),
// failing on missing records, disallowed unrelates, duplicate `#id`s, or
// unknown `#ref`s before any write occurs.
export async function planGraph(
  ctx: PlanContext,
  model: Model,
  stored: Row | undefined,
  body: Row,
  forcedValues?: Row
): Promise<GraphPlan> {
  const state: PlanState = {
    nodes: [],
    nodesByRefId: new Map(),
    pendingRefs: [],
    deletedRows: [],
    unrelatedRows: [],
    orphanParentFkOwnedOnes: [],
    linkChanges: []
  }

  const rootNode = await planNode(
    ctx,
    state,
    model,
    stored,
    body,
    undefined,
    forcedValues
  )
  resolvePendingRefs(state)
  return {
    rootNode,
    nodes: state.nodes,
    deletedRows: state.deletedRows,
    unrelatedRows: state.unrelatedRows,
    orphanParentFkOwnedOnes: state.orphanParentFkOwnedOnes,
    linkChanges: state.linkChanges
  }
}

async function planNode(
  ctx: PlanContext,
  state: PlanState,
  model: Model,
  stored: Row | undefined,
  body: Row,
  parentBinding?: KeyBinding,
  forcedValues?: Row
): Promise<GraphNode> {
  const allowId = (
    !stored && (
      !ctx.fromClient ||
      !model.dialect.isGeneratedId(model.getColumn(model.idColumn))
    )
  )
  const staticValues = extractColumnValues(model, body, allowId)
  const lockedKeys = new Set<string>()
  if (forcedValues) {
    for (const [key, value] of Object.entries(forcedValues)) {
      if (stored) {
        // Reject attempts to move an existing record out of its relation scope
        // before touching the database (works even without `transacted: true`):
        if (key in staticValues && !equals(staticValues[key], value)) {
          throw createNotFoundError(model, stored[model.idColumn])
        }
      } else {
        staticValues[key] = value
      }
      lockedKeys.add(key)
    }
  }
  const bindings: KeyBinding[] = parentBinding ? [parentBinding] : []
  if (parentBinding) {
    // Structural parent binding wins over any column value in `body`:
    delete staticValues[parentBinding.from]
    lockedKeys.add(parentBinding.from)
  }

  const node: GraphNode = {
    model,
    stored,
    body,
    staticValues,
    bindings
  }
  state.nodes.push(node)

  const refId = body['#id']
  if (typeof refId === 'string') {
    if (state.nodesByRefId.has(refId)) {
      throw new HttpError(400, `Duplicate graph id: '${refId}'.`)
    }
    state.nodesByRefId.set(refId, node)
  }

  if (!ctx.graph) return node

  for (const [name, relation] of Object.entries(model.relations)) {
    if (!Object.hasOwn(body, name) || body[name] === undefined) continue
    // Never let nested relation payloads override a structural parent binding
    // or a controller-enforced parent foreign key:
    if (relation.hasForeignKey && lockedKeys.has(relation.from)) {
      if (
        stored &&
        forcedValues &&
        Object.hasOwn(forcedValues, relation.from)
      ) {
        const refValue = body[name]
        const targetKey = isPlainObject(refValue)
          ? refValue[relation.to]
          : undefined
        if (
          !isPlainObject(refValue) ||
          typeof refValue['#ref'] === 'string' ||
          !equals(targetKey, forcedValues[relation.from])
        ) {
          throw createNotFoundError(model, stored[model.idColumn])
        }
      }
      continue
    }
    if (!relation.owned && relation.hasForeignKey) {
      const refValue = body[name]
      if (refValue === null) {
        staticValues[relation.from] = null
      } else if (typeof refValue?.['#ref'] === 'string') {
        delete staticValues[relation.from]
        state.pendingRefs.push({ node, relation, ref: refValue['#ref'] })
      } else if (
        ctx.insertRelated &&
        isPlainObject(refValue) &&
        !isBareReference(refValue, relation.to)
      ) {
        delete staticValues[relation.from]
        const relatedNode = await planNode(
          ctx,
          state,
          relation.model,
          undefined,
          refValue
        )
        bindings.push({
          target: relatedNode,
          from: relation.from,
          to: relation.to,
          isRef: false,
          nullable: !model.getColumn(relation.from).notNull
        })
      } else {
        staticValues[relation.from] = refValue[relation.to]
      }
    } else if (relation.owned && relation.hasForeignKey) {
      await planParentFkOwnedOne(ctx, state, node, relation, body[name])
    } else if (relation.through) {
      await planLinks(
        ctx,
        state,
        node,
        relation,
        stored?.[name] ?? [],
        body[name]
      )
    } else if (relation.owned && relation.many) {
      await planOwnedMany(
        ctx,
        state,
        node,
        relation,
        stored?.[name] ?? [],
        body[name]
      )
    } else if (relation.many) {
      await planRelatedMany(ctx, state, node, relation, body[name])
    } else if (relation.owned && !relation.hasForeignKey) {
      await planInverseOwnedOne(
        ctx,
        state,
        node,
        relation,
        stored?.[name] ?? null,
        body[name]
      )
    }
  }

  return node
}

async function planParentFkOwnedOne(
  ctx: PlanContext,
  state: PlanState,
  parentNode: GraphNode,
  relation: ModelRelation,
  incoming: Row | null
) {
  const childModel = relation.model
  const storedChild: Row | null = parentNode.stored?.[relation.name] ?? null

  if (incoming === null) {
    parentNode.staticValues[relation.from] = null
    if (storedChild) {
      state.orphanParentFkOwnedOnes.push({
        model: childModel,
        stored: storedChild
      })
    }
  } else {
    const incomingId = incoming[childModel.idColumn]
    const isSameChild = (
      !ctx.insertRelated &&
      storedChild &&
      incomingId != null &&
      incomingId === storedChild[childModel.idColumn]
    )
    if (!ctx.insertRelated && incomingId != null && !isSameChild) {
      throw createNotFoundError(childModel, incomingId)
    }
    const childNode = await planNode(
      ctx,
      state,
      childModel,
      isSameChild ? storedChild : undefined,
      incoming
    )
    delete parentNode.staticValues[relation.from]
    parentNode.bindings.push({
      target: childNode,
      from: relation.from,
      to: relation.to,
      isRef: false,
      nullable: !parentNode.model.getColumn(relation.from).notNull
    })
    if (!isSameChild && storedChild) {
      state.orphanParentFkOwnedOnes.push({
        model: childModel,
        stored: storedChild
      })
    }
  }
}

async function planOwnedMany(
  ctx: PlanContext,
  state: PlanState,
  parentNode: GraphNode,
  relation: ModelRelation,
  stored: Row[],
  incoming: Row[]
) {
  const childModel = relation.model
  const idColumn = childModel.idColumn
  const storedById = new Map(stored.map(row => [row[idColumn], row]))

  if (!ctx.insertRelated) {
    for (const row of incoming) {
      if (row[idColumn] != null && !storedById.has(row[idColumn])) {
        throw createNotFoundError(childModel, row[idColumn])
      }
    }
  }

  const getIds = (rows: Row[]) => new Set(rows.map(row => row[idColumn]))
  const removedIds = getIds(incoming.filter(row => row[removedProp]))
  const savedRows = incoming.filter(row => !row[removedProp])
  const seenIds = new Set<unknown>()
  for (const row of savedRows) {
    const id = row[idColumn]
    if (id != null) {
      if (seenIds.has(id)) {
        throw new HttpError(
          400,
          `Duplicate id '${id}' in relation '${relation.name}'.`
        )
      }
      seenIds.add(id)
    }
  }
  const savedIds = getIds(savedRows)
  for (const row of stored) {
    const id = row[idColumn]
    if (ctx.delta ? removedIds.has(id) : !savedIds.has(id)) {
      state.deletedRows.push({ model: childModel, stored: row })
    }
  }

  const nullable = !childModel.getColumn(relation.to).notNull
  for (const row of savedRows) {
    const storedChild = ctx.insertRelated
      ? undefined
      : storedById.get(row[idColumn])
    await planNode(ctx, state, childModel, storedChild, row, {
      target: parentNode,
      from: relation.to,
      to: relation.from,
      isRef: false,
      nullable
    })
  }
}

// The lists of relations that neither own nor link their records relate those
// that they name by id, and insert the others (and in `insertRelated` mode,
// insert all rows with their explicit ids). Saves unrelate the related records
// that their lists leave out, and deltas those that they mark.
async function planRelatedMany(
  ctx: PlanContext,
  state: PlanState,
  parentNode: GraphNode,
  relation: ModelRelation,
  incoming: Row[]
) {
  const { name, model: relatedModel, from, to } = relation
  const { idColumn } = relatedModel
  const nullable = !relatedModel.getColumn(to).notNull

  if (ctx.insertRelated) {
    for (const row of incoming) {
      await planNode(ctx, state, relatedModel, undefined, row, {
        target: parentNode,
        from: to,
        to: from,
        isRef: false,
        nullable
      })
    }
    return
  }

  const getIds = (rows: Row[]) =>
    rows.map(row => row[idColumn]).filter(id => id != null)
  const incomingIds = getIds(incoming)
  const parentKey = parentNode.stored?.[from]
  const conditions = [
    ...(parentNode.stored ? [eq(relatedModel.getColumn(to), parentKey)] : []),
    ...(
      incomingIds.length > 0
        ? [inArray(relatedModel.getColumn(idColumn), incomingIds)]
        : []
    )
  ]
  const relationWhere = buildWhere(relatedModel, relation.where)
  const stored: Row[] =
    conditions.length > 0
      ? await ctx.tx
          .select()
          .from(relatedModel.table)
          .where(
            and(
              conditions.length === 1 ? conditions[0] : or(...conditions),
              relationWhere
            )
          )
      : []

  const storedById = new Map(stored.map(row => [row[idColumn], row]))
  const relatedIds = new Set(
    parentNode.stored
      ? getIds(stored.filter(row => row[to] === parentKey))
      : []
  )
  const removedIds = getIds(incoming.filter(row => row[removedProp]))
  const savedRows = incoming.filter(row => !row[removedProp])
  const savedIds = getIds(savedRows)

  const missingId = (
    removedIds.find(id => !relatedIds.has(id)) ??
    savedIds.find(id => !storedById.has(id))
  )
  if (missingId !== undefined) {
    throw createNotFoundError(relatedModel, missingId)
  }

  const unrelatedIds = ctx.delta
    ? removedIds
    : [...relatedIds].filter(id => !savedIds.includes(id))
  if (unrelatedIds.length > 0 && relatedModel.getColumn(to).notNull) {
    throw new HttpError(
      400,
      `Unable to unrelate the records of the relation '${name}' of the ` +
      `model '${parentNode.model.name}': '${to}' of the model ` +
      `'${relatedModel.name}' is required.`
    )
  }
  for (const id of unrelatedIds) {
    state.unrelatedRows.push({
      model: relatedModel,
      stored: storedById.get(id)!,
      foreignKey: to
    })
  }
  for (const row of savedRows) {
    await planNode(
      ctx,
      state,
      relatedModel,
      storedById.get(row[idColumn]),
      row,
      {
        target: parentNode,
        from: to,
        to: from,
        isRef: false,
        nullable
      }
    )
  }
}

async function planInverseOwnedOne(
  ctx: PlanContext,
  state: PlanState,
  parentNode: GraphNode,
  relation: ModelRelation,
  storedChild: Row | null,
  incoming: Row | null
) {
  const childModel = relation.model
  const nullable = !childModel.getColumn(relation.to).notNull
  if (incoming === null) {
    if (storedChild) {
      state.deletedRows.push({ model: childModel, stored: storedChild })
    }
    return
  }
  const incomingId = incoming[childModel.idColumn]
  const isSame = (
    !ctx.insertRelated &&
    storedChild &&
    incomingId != null &&
    incomingId === storedChild[childModel.idColumn]
  )
  if (!ctx.insertRelated && incomingId != null && !isSame) {
    throw createNotFoundError(childModel, incomingId)
  }
  if (!isSame && storedChild) {
    state.deletedRows.push({ model: childModel, stored: storedChild })
  }
  await planNode(
    ctx,
    state,
    childModel,
    isSame ? storedChild : undefined,
    incoming,
    {
      target: parentNode,
      from: relation.to,
      to: relation.from,
      isRef: false,
      nullable
    }
  )
}

async function planLinks(
  ctx: PlanContext,
  state: PlanState,
  parentNode: GraphNode,
  relation: ModelRelation,
  stored: Row[],
  incoming: Row[] | Row | null
) {
  const { extras } = relation.through!
  const list = relation.many
    ? (incoming as Row[])
    : incoming
      ? [incoming as Row]
      : []
  const activeItems = list.filter(item => !item[removedProp])
  const items: PlannedLinkItem[] = []

  for (const item of activeItems) {
    const extraValues = Object.fromEntries(
      extras.filter(key => key in item).map(key => [key, item[key]])
    )
    if (typeof item['#ref'] === 'string') {
      items.push({ targetRef: item['#ref'], extras: extraValues })
    } else if (ctx.insertRelated) {
      const targetData = Object.fromEntries(
        Object.entries(item).filter(([key]) => !extras.includes(key))
      )
      if (isBareReference(targetData, relation.to)) {
        items.push({ targetKey: targetData[relation.to], extras: extraValues })
      } else {
        const targetNode = await planNode(
          ctx,
          state,
          relation.model,
          undefined,
          targetData
        )
        items.push({ targetNode, extras: extraValues })
      }
    } else {
      items.push({ targetKey: item[relation.to], extras: extraValues })
    }
  }

  const deltaRemovedKeys =
    ctx.delta && relation.many
      ? list.filter(item => item[removedProp]).map(item => item[relation.to])
      : []

  state.linkChanges.push({
    parentNode,
    relation,
    stored,
    deltaRemovedKeys,
    items
  })
}

function resolvePendingRefs(state: PlanState) {
  for (const { node, relation, ref } of state.pendingRefs) {
    const target = state.nodesByRefId.get(ref)
    if (!target) {
      throw new HttpError(400, `Unknown graph reference: '${ref}'.`)
    }
    node.bindings.push({
      target,
      from: relation.from,
      to: relation.to,
      isRef: true,
      nullable: !node.model.getColumn(relation.from).notNull
    })
  }
  for (const change of state.linkChanges) {
    for (const item of change.items) {
      if (item.targetRef !== undefined) {
        const target = state.nodesByRefId.get(item.targetRef)
        if (!target) {
          throw new HttpError(
            400,
            `Unknown graph reference: '${item.targetRef}'.`
          )
        }
        item.targetNode = target
      }
    }
  }
}

function extractColumnValues(model: Model, body: Row, allowId = false): Row {
  const values: Row = {}
  for (const key of Object.keys(model.columns)) {
    if (key in body && (allowId || key !== model.idColumn)) {
      values[key] = body[key]
    }
  }
  return values
}

function isBareReference(value: Row, key: string) {
  const keys = Object.keys(value)
  return keys.length === 1 && keys[0] === key && value[key] != null
}
