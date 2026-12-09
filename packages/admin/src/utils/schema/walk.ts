import SchemaContext from '../../SchemaContext.ts'
import { computed, toRaw, type ComputedRef } from 'vue'
import { isArray, isObject, isFunction } from '@ditojs/utils'
import { appendDataPath } from '../data.ts'
import {
  getSourceType,
  getItemAdapter,
  getChildSourceSchemas,
  getOptionsDataSchema
} from './types.ts'
import {
  someNestedSchemaComponent,
  hasNestedData,
  isPanelWithOwnData,
  isSourceWithResource,
  isListSource
} from './structure.ts'
import {
  hasFormSchema,
  hasMultipleFormSchemas,
  getFormSchemas,
  getItemFormSchema,
  getItemFormSchemaFromForms,
  hasSubmitButton
} from './lookup.ts'
import {
  shouldRenderSchema,
  callOrLog,
  hasValueFromDataSchema
} from './value.ts'
import {
  createPropertyNodes,
  getFieldPropertyNode,
  isPropertyPerEntry,
  mergePropertyNodes,
  type PropertyNode
} from './properties.ts'
import type { ItemAdapter } from './types.ts'
import type { Services } from '../services.ts'
import type { Data, Schema } from '../types.ts'

// The source of the items in a value:
export interface DataSource {
  isList: boolean
  hasForms: boolean
  idKey: string
  orderKey: string | null
  hasItemTypes: boolean
  hasResource: boolean
  hasSubmitButton: boolean
  itemAdapter: ItemAdapter | null
}

// The relation of a value to records, by the schema that relates them:
export interface DataRelation {
  schema: Schema
  hasOptions: boolean
}

// The forms of the items of a source, and its child sources:
export interface ItemForms {
  forms: Record<string, Schema>
  childSourceSchemas: Schema[]
}

// The schema that the data model records a value by, in its form:
export interface RecordedSchema {
  schema: Schema
  form: Schema
}

// A value of the data, which answers for it:
export interface DataNode {
  name: string
  source: DataSource | null
  relation: DataRelation | null
  // The fields that edit the value, unless it's a written property:
  fields?: NodeField[]
  getRelevantNode(entry: DataEntry): DataNode | null
  // The node of the value's property, `null` for types without a value:
  getPropertyNode(entry: DataEntry): PropertyNode | null
  getRecordedSchema(entry: DataEntry): RecordedSchema | null
  getItemForms(entry: DataEntry): ItemForms[]
}

// The value at a node that `walkData()` visits, with the data that holds it:
export interface DataEntry {
  node: DataNode
  data: Data
  // The source of `data`, if it is an item:
  source: DataSource | null
  name: string
  dataPath: string | null
  // The data path of `data`, which wrapped values keep:
  itemDataPath: string | null
  // The copy of `data` that the walk builds, if any, and of the root data:
  serializedData: Data | null
  serializedRootData: Data | null
  services: Services | null
  rootData: Data | null
}

// A field of the value of an entry:
export type FieldEntry = Omit<DataEntry, 'node'> & { schema: Schema }

interface FieldNodesOptions {
  services: Services | null
  rootData: Data | null
}

// The sections, tabs and panels that contain a field, which have no name in
// the data, only a key in component paths:
interface FieldContainer {
  schema: Schema
  name: string | null
  key?: string
}

// A field of a node, in its containers:
interface NodeField {
  schema: Schema
  name: string
  containers: FieldContainer[]
}

// A value of a form's data with the fields that edit it, in form order:
export class FieldNode implements DataNode {
  name: string
  fields: NodeField[]
  source: DataSource | null
  relation: DataRelation | null
  #propertyNode: ComputedRef<PropertyNode | null> | null = null
  #hasConditions: boolean

  constructor(name: string, fields: NodeField[]) {
    this.name = name
    this.fields = fields
    // Fields of the same value agree on its shape, the first one with items
    // tells it, and the first one with `relate` its relation:
    const sourceField = fields.find(
      ({ schema }) => getSourceType(schema) || hasFormSchema(schema)
    )
    this.source = sourceField ? getSchemaSource(sourceField.schema) : null
    const relationField = fields.find(({ schema }) => schema.relate)
    this.relation = relationField
      ? {
          schema: relationField.schema,
          hasOptions: !!getOptionsDataSchema(relationField.schema)
        }
      : null
    // Only an `if` in the fields or their containers can hide them:
    this.#hasConditions = fields.some(({ schema, containers }) =>
      [schema, ...containers.map(({ schema }) => schema)].some(hasCondition)
    )
  }

  // The node of the value with only its relevant fields, `null` without any:
  getRelevantNode(entry: DataEntry): FieldNode | null {
    const fields = this.#hasConditions
      ? this.fields.filter(field => isRelevantField(field, entry))
      : this.fields
    return fields.length === this.fields.length
      ? this
      : fields.length > 0
        ? new FieldNode(this.name, fields)
        : null
  }

  // The node of the value's property, merged from its fields, `null` if they
  // hold no value. Nodes with only their relevant fields merge per entry:
  getPropertyNode(entry: DataEntry): PropertyNode | null {
    const getNode = (entry: DataEntry) =>
      mergePropertyNodes(
        this.name,
        this.fields.map(({ schema }) =>
          getFieldPropertyNode(schema, this.name, entry)
        )
      )
    const { services } = entry
    if (
      this.fields.some(({ schema }) =>
        isPropertyPerEntry(schema, this.name, services)
      )
    ) {
      return getNode(entry)
    } else {
      // The cached properties of fields only depend on the services:
      // Their nodes only read the services of the entry:
      this.#propertyNode ??= computed(() => getNode({ services } as DataEntry))
      return this.#propertyNode.value
    }
  }

  // The property's record of the data model for `computeValue()`, else of the
  // first field with a value from data or options:
  getRecordedSchema(entry: DataEntry): RecordedSchema | null {
    const field = this.fields.find(
      ({ schema }) => (
        hasValueFromDataSchema(schema) || getOptionsDataSchema(schema)
      )
    )
    return (
      this.getPropertyNode(entry)?.getRecordedSchema() ?? (
        field
          ? {
              schema: field.schema,
              form: { fields: { [this.name]: field.schema } }
            }
          : null
      )
    )
  }

  // The forms of the items in the value, of each field that holds them:
  getItemForms(entry: DataEntry): ItemForms[] {
    return this.fields
      .filter(({ schema }) => hasFormSchema(schema))
      .map(({ schema }) => ({
        forms: getFormSchemas(schema, createContext(schema, entry)),
        childSourceSchemas: getChildSourceSchemas(schema)
      }))
  }
}

// The nodes of the forms without `fields()` callbacks, computed so that the
// forms that these callbacks create get new nodes once they're set up. Forms
// with written `properties` have a node per property:
const nodesByForm = new WeakMap<
  Schema,
  ComputedRef<Map<string, DataNode> | null>
>()

// Walk `data` along the nodes of `schema` and of the forms of the items, and
// visit each node that `shouldVisit()` accepts, before the items that
// `shouldWalk()` lets in, with `after()` after them. With
// `shouldSkipIrrelevant`, visited nodes hold only their relevant fields.
// NOTE: Items with an item adapter are walked wrapped, also an item of
// `sourceSchema` that the walk starts at. Walks that build a copy in
// `serializedData` walk the values that `visit()` sets in it.
export function walkData(
  schema: Schema,
  data: Data,
  {
    dataPath = null,
    sourceSchema = null,
    services = null,
    rootData = data,
    serializedData = null,
    shouldWalk = () => true,
    shouldVisit = () => true,
    shouldSkipSourcesWithResource = false,
    shouldSkipIrrelevant = false,
    visit,
    after = null
  }: {
    dataPath?: string | null
    // The source of `data`, when the walk starts at one of its items:
    sourceSchema?: Schema | null
    services?: Services | null
    rootData?: Data | null
    serializedData?: Data | null
    shouldWalk?: (entry: DataEntry) => boolean
    shouldVisit?: (entry: DataEntry) => boolean
    shouldSkipSourcesWithResource?: boolean
    shouldSkipIrrelevant?: boolean
    visit: (entry: DataEntry) => void
    after?: ((entry: DataEntry) => void) | null
  }
): Data {
  // The copy of the root data, if the walk builds one:
  const serializedRootData = serializedData

  const walkNodes = (
    nodes: Map<string, DataNode>,
    data: Data,
    source: DataSource | null,
    dataPath: string | null,
    serializedData: Data | null,
    wrappedValueName: string | null = null
  ) => {
    for (const node of nodes.values()) {
      const { name } = node
      const entry: DataEntry = {
        node,
        data,
        source,
        name,
        dataPath:
          name !== wrappedValueName ? getDataPath(dataPath, name) : dataPath,
        // The data path of `data`, which wrapped values keep:
        itemDataPath: dataPath,
        serializedData,
        serializedRootData,
        services,
        rootData
      }
      if (
        !(shouldSkipSourcesWithResource && node.source?.hasResource) &&
        shouldVisit(entry)
      ) {
        const relevantNode = shouldSkipIrrelevant
          ? node.getRelevantNode(entry)
          : node
        if (relevantNode) {
          entry.node = relevantNode
          visit(entry)
          if (shouldWalk(entry)) {
            walkItems(entry)
          }
          after?.(entry)
        }
      }
    }
  }

  const walkItems = (entry: DataEntry) => {
    const { node, data, name, dataPath, serializedData } = entry
    const { source } = node
    // Only read the values of sources with forms, or tracked walks would
    // depend on all values:
    const value = source?.hasForms ? (serializedData ?? data)[name] : null
    if (source && value != null) {
      const { itemAdapter } = source
      const sources = node.getItemForms(entry)
      const wrappedValueName = itemAdapter?.name ?? null
      // Return the copy of the item when building a copy:
      const walkItem = (value: any, index: number | null = null) => {
        // The values in the copy hold their items wrapped already:
        const item =
          itemAdapter && !serializedData ? itemAdapter.wrap(value) : value
        // Values that aren't objects hold no data of the forms, e.g. ones
        // that `computeValue()` converts to objects:
        if (isObject(item)) {
          const itemDataPath =
            index !== null ? getDataPath(dataPath, index) : dataPath
          const nodes = getItemNodes(sources, item, itemDataPath, {
            services,
            rootData
          })
          if (nodes && serializedData) {
            const serializedItem = cloneItem(source, item)
            walkNodes(
              nodes,
              item,
              source,
              itemDataPath,
              serializedItem,
              wrappedValueName
            )
            return serializedItem
          } else if (nodes) {
            walkNodes(
              nodes,
              item,
              source,
              itemDataPath,
              null,
              wrappedValueName
            )
            const unwrapped = itemAdapter ? itemAdapter.unwrap(item) : value
            if (unwrapped !== value) {
              if (index !== null) {
                data[name][index] = unwrapped
              } else {
                data[name] = unwrapped
              }
            }
          } else if (serializedData) {
            // Items without a matching form, e.g. of unknown types, stay as
            // they are, as shallow copies in copies:
            return { ...item }
          }
        }
        return value
      }
      if (isArray(value)) {
        if (serializedData) {
          serializedData[name] = value.map(walkItem)
        } else {
          value.forEach(walkItem)
        }
      } else if (!source.isList) {
        // Lists only hold items in arrays. Apps may store them in other values
        // that `computeValue()` converts, e.g. objects by type:
        const item = walkItem(value)
        if (serializedData) {
          serializedData[name] = item
        }
      }
    }
  }

  walkNodes(
    getFieldNodes(schema, data, dataPath, { services, rootData }),
    data,
    sourceSchema ? getSchemaSource(sourceSchema) : null,
    dataPath,
    serializedData,
    getItemAdapter(sourceSchema)?.name
  )
  return data
}

// The nodes of the item in the forms of all its sources, with their child
// sources as fields of the forms, unless they have fields or properties of
// their name:
export function getItemNodes(
  sources: ItemForms[],
  item: Data,
  dataPath: string | null,
  options: FieldNodesOptions
): Map<string, DataNode> | null {
  const forms = new Set<Schema>()
  const childSourceSchemas: Schema[] = []
  for (const source of sources) {
    const form = getItemFormSchemaFromForms(source.forms, item)
    if (form && !forms.has(form)) {
      forms.add(form)
      childSourceSchemas.push(
        ...source.childSourceSchemas.filter(
          ({ name }) => !(form.fields ?? form.properties)?.[name]
        )
      )
    }
  }
  const nodesList = [...forms].map(form =>
    getFieldNodes(form, item, dataPath, options)
  )
  return nodesList.length === 1 && childSourceSchemas.length === 0
    ? nodesList[0]
    : nodesList.length > 0
      ? mergeFieldNodes(nodesList, childSourceSchemas)
      : null
}

// The nodes of the form `schema` for `data`. The fields of `fields()` callbacks
// depend on the data, like when rendered:
export function getFieldNodes(
  schema: Schema,
  data: Data,
  dataPath: string | null,
  { services, rootData }: FieldNodesOptions
): Map<string, DataNode> {
  let nodes = nodesByForm.get(toRaw(schema))
  if (!nodes) {
    nodes = computed((): Map<string, DataNode> | null => {
      if (schema.properties) {
        return createPropertyNodes(schema.properties)
      }
      let hasFieldsCallbacks = false
      const nodes = createFieldNodes(schema, schema => {
        hasFieldsCallbacks ||= isFunction(schema.fields)
        return schema.fields
      })
      return hasFieldsCallbacks ? null : nodes
    })
    nodesByForm.set(toRaw(schema), nodes)
  }
  return (
    nodes.value ??
    createFieldNodes(schema, schema =>
      isFunction(schema.fields)
        ? getItemFormSchema(
            schema,
            data,
            new SchemaContext(services, {
              schema,
              nested: false,
              data,
              dataPath,
              rootData
            })
          ).fields
        : schema.fields
    )
  )
}

// Unnested sections contribute their fields to the nodes of their form, and so
// do tabs and panels, and nested panels hold their data like nested fields:
function createFieldNodes(
  schema: Schema,
  getFields: (schema: Schema) => Record<string, Schema> | undefined
): Map<string, FieldNode> {
  const nodes = new Map<string, FieldNode>()

  const addFields = (
    fields: Record<string, Schema> | undefined,
    containers: FieldContainer[]
  ) => {
    for (const [name, field] of Object.entries(fields || {})) {
      // The fields of panels with their own data don't edit the form's data:
      if (!isPanelWithOwnData(field)) {
        if (hasNestedData(field)) {
          const nodeField: NodeField = { schema: field, name, containers }
          addFieldNode(nodes, nodeField)
          // Their panels display the data that contains them:
          addTabsOrPanels(field.panels, [...containers, nodeField])
        } else {
          addSchema(field, [...containers, { schema: field, name }])
        }
      }
    }
  }

  const addTabsOrPanels = (
    schemas: Record<string, Schema> | undefined,
    containers: FieldContainer[]
  ) => {
    for (const [key, schema] of Object.entries(schemas || {})) {
      if (hasNestedData(schema)) {
        addFields({ [key]: schema }, containers)
      } else if (!isPanelWithOwnData(schema)) {
        // Tabs and panels have no name in the data, only a key in component
        // paths:
        addFields(schema.fields, [...containers, { schema, name: null, key }])
      }
    }
  }

  const addSchema = (schema: Schema, containers: FieldContainer[]) => {
    addFields(getFields(schema), containers)
    addTabsOrPanels(schema.tabs, containers)
    addTabsOrPanels(schema.panels, containers)
  }

  addSchema(schema, [])
  return nodes
}

// A field is relevant unless it or a section, tab or panel that contains it is
// hidden, like when rendered, also nested sections whose fields are all hidden.
// An `if` that fails counts as shown:
function isRelevantField(field: NodeField, entry: DataEntry): boolean {
  return [...field.containers, field].every(({ schema, name }) => {
    // Fields with panels contain the fields of their panels, at their own data
    // path:
    const dataPath =
      name === entry.name
        ? entry.dataPath
        : hasNestedData(schema)
          ? getDataPath(entry.itemDataPath, name)
          : entry.itemDataPath
    const context = createContext(schema, { ...entry, name, dataPath })
    return callOrLog(() => shouldRenderSchema(schema, context), true)
  })
}

// Like in `shouldRenderSchema()`, only an `if` hides schemas, also one in their
// components:
function hasCondition(schema: Schema): boolean {
  return (
    schema.if !== undefined ||
    someNestedSchemaComponent(schema, hasCondition)
  )
}

// The same contexts as the rendered components get:
function createContext(
  schema: Schema,
  entry: Omit<DataEntry, 'name'> & { name: string | null }
) {
  return SchemaContext.createForSchema(entry.services, { ...entry, schema })
}

// Walks without data paths have none in the data either:
function getDataPath(
  dataPath: string | null,
  token: string | number | null
): string | null {
  return dataPath != null ? appendDataPath(dataPath, token) : null
}

// Nodes describe their fields once complete, so add fields with new nodes:
function addFieldNode(nodes: Map<string, FieldNode>, field: NodeField) {
  const fields = nodes.get(field.name)?.fields ?? []
  nodes.set(field.name, new FieldNode(field.name, [...fields, field]))
}

// The source of the items of a schema, in the shape that nodes describe it:
export function getSchemaSource(schema: Schema): DataSource {
  return {
    isList: isListSource(schema),
    // Sources of views have no forms of their own, and their items aren't
    // walked:
    hasForms: hasFormSchema(schema),
    idKey: schema.idKey || 'id',
    orderKey: schema.orderKey ?? null,
    // Items of several forms hold the name of their form in `type`:
    hasItemTypes: hasMultipleFormSchemas(schema),
    hasResource: isSourceWithResource(schema),
    // Sources with a resource and a submit button save their edits on submit:
    hasSubmitButton: hasSubmitButton(schema.buttons),
    itemAdapter: getItemAdapter(schema)
  }
}

// Items reference the records that a field of their id chooses from its
// options. Return the schema of that field, `null` for other values:
export function getReferenceSchema({
  node,
  source
}: Pick<DataEntry, 'node' | 'source'>): Schema | null {
  const field =
    node.name === source?.idKey
      ? node.fields?.find(({ schema }) => getOptionsDataSchema(schema))
      : null
  return field?.schema ?? null
}

// Copy what identifies the item, for its serialized values to be added to:
export function cloneItem(source: DataSource, item: Data): Data {
  const copy: Data = {}
  const { idKey, orderKey, hasItemTypes } = source
  const id = item[idKey]
  if (id !== undefined) {
    copy[idKey] = id
  }
  if (hasItemTypes) {
    copy.type = item.type
  }
  if (orderKey) {
    copy[orderKey] = item[orderKey]
  }
  return copy
}

// Merge the nodes of the forms of an item into new nodes, with child sources:
function mergeFieldNodes(
  nodesList: Map<string, DataNode>[],
  childSourceSchemas: Schema[]
): Map<string, FieldNode> {
  const merged = new Map<string, FieldNode>()
  for (const nodes of nodesList) {
    for (const { fields } of nodes.values()) {
      // Only nodes of fields merge, as items of written properties have one
      // form:
      for (const field of fields!) {
        addFieldNode(merged, field)
      }
    }
  }
  for (const child of childSourceSchemas) {
    addFieldNode(merged, { schema: child, name: child.name, containers: [] })
  }
  return merged
}
