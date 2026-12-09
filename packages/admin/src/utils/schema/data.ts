import SchemaContext from '../../SchemaContext.ts'
import { getUid } from '../uid.ts'
import { SchemaGraph } from '../SchemaGraph.ts'
import { getRelativeDataPath, getItemDataPath } from '../data.ts'
import { isArray, isFunction, resolveDataPath } from '@ditojs/utils'
import { getSchemaValue } from './value.ts'
import { getLabelForValue } from './options.ts'
import {
  walkData,
  cloneItem,
  getSchemaSource,
  getReferenceSchema,
  type DataEntry,
  type DataSource
} from './walk.ts'
import { getFormSchemas, getItemFormSchema } from './lookup.ts'
import type { Context } from './types.ts'
import type { ValueError } from '../DataErrors.ts'
import type { Services } from '../services.ts'
import type { Data, Schema } from '../types.ts'

// The options of the walks through data:
interface WalkOptions {
  services?: Services | null
  rootData?: Data | null
}

// The data paths of computed values may change, e.g. when items move:
type DataPathGetter = string | null | (() => string | null)

export function getCreatableForms(
  schema: Schema,
  context: Context
): Record<string, Schema> {
  return Object.fromEntries(
    Object.entries(getFormSchemas(schema, context)).filter(([, form]) =>
      getSchemaValue('creatable', {
        type: Boolean,
        default: true,
        schema: form,
        context
      })
    )
  )
}

// Set missing values to their defaults to watch them for changes, and number
// list items by their order key to store their order even if it never changes.
export function initializeData(
  schema: Schema,
  data: Data = {},
  services?: Services | null,
  {
    dataPath = null,
    rootData = data,
    shouldSkipSourcesWithResource = false,
    // New data starts with all defaults for `computeValue()` to rely on, but in
    // loaded data, `computeValue()` may derive missing values instead:
    shouldSetDefaultsOfComputedValues = true
  }: {
    dataPath?: string | null
    rootData?: Data | null
    shouldSkipSourcesWithResource?: boolean
    shouldSetDefaultsOfComputedValues?: boolean
  } = {}
): Data {
  const visit = (entry: DataEntry) => {
    const { node, data, name } = entry
    node.getPropertyNode(entry)?.setDefaultValue(entry, {
      shouldSetDefaultsOfComputedValues
    })
    const { source } = node
    if (source && hasItemsNumberedByOrderKey(source) && isArray(data[name])) {
      updateOrder(source, data[name])
    }
  }

  return walkData(schema, data, {
    dataPath,
    services,
    rootData,
    shouldSkipSourcesWithResource,
    visit
  })
}

// Never write into `data`, as `DataModel` writes the computed values. Functions
// in `dataPath` are only called by computes that read it, e.g. through `index`.
// Return `undefined` when nothing is computed, for the value to stay.
export function getComputedValue(
  schema: Schema,
  data: Data,
  name: string,
  dataPath: DataPathGetter,
  {
    itemDataPath = null,
    services = null,
    rootData = null,
    getOptions = null
  }: WalkOptions & {
    itemDataPath?: DataPathGetter
    getOptions?: (() => unknown) | null
  } = {}
): any {
  const context = () =>
    // Pass a function, so the `options` getter isn't evaluated on creation:
    new SchemaContext(services, () => {
      const properties = {
        schema,
        // Override value to prevent endless recursion through `this.value` in
        // `SchemaContext`, and read it lazily, so `computeValue()` only depends
        // on it if it reads it:
        get value() {
          return data[name]
        },
        name,
        nested: true,
        data,
        get dataPath() {
          return isFunction(dataPath) ? dataPath() : dataPath
        },
        get itemDataPath() {
          return isFunction(itemDataPath) ? itemDataPath() : itemDataPath
        },
        rootData
      }
      if (getOptions) {
        Object.defineProperty(properties, 'options', {
          get: getOptions,
          enumerable: true
        })
      }
      return properties
    })
  const { computeValue } = schema
  // Like the data model, only compute values of shown components, as
  // `computeValue()` may rely on the conditions of `if`:
  if (
    computeValue &&
    getSchemaValue('if', {
      type: Boolean,
      schema,
      context: context(),
      default: true
    })
  ) {
    return computeValue(context())
  }
}

export function serializeData(
  schema: Schema,
  sourceSchema: Schema | null,
  data: Data,
  dataPath: string,
  {
    services,
    rootData,
    target
  }: WalkOptions & { target?: 'server' | 'clipboard' } = {}
): Data {
  const options = { services, rootData, target }
  // Data without a source, e.g. of dialogs and panels, has nothing to identify:
  const serializedRootData = sourceSchema
    ? cloneItem(getSchemaSource(sourceSchema), data)
    : {}
  const graph = new SchemaGraph(dataPath)
  // Resolve the property of each value once, for `visit()` and `after()`:
  const propertyNodesByEntry = new WeakMap<
    DataEntry,
    ReturnType<DataEntry['node']['getPropertyNode']>
  >()

  // Walks that build a copy have `serializedData` in their entries:
  const visit = (entry: DataEntry) => {
    const serializedData = entry.serializedData!
    const { node, data, name } = entry
    const propertyNode = node.getPropertyNode(entry)
    propertyNodesByEntry.set(entry, propertyNode)
    // Save missing values, and `null` in values that aren't `nullable`, with
    // the default of their property:
    const value = propertyNode?.shouldSetDefaultValue(entry)
      ? propertyNode.getDefaultValue(entry)
      : data[name]
    // The forms of the items expect them wrapped by the item adapter of the
    // source, so wrap before and unwrap after. Always shallow-clone arrays:
    const itemAdapter = node.source?.itemAdapter
    serializedData[name] = isArray(value)
      ? itemAdapter
        ? value.map(itemAdapter.wrap)
        : [...value]
      : value
  }

  const after = (entry: DataEntry) => {
    const serializedData = entry.serializedData!
    const { node, data, name, itemDataPath } = entry
    // The walk starts at `dataPath`, so its entries have data paths:
    const dataPath = entry.dataPath!
    const { source, relation } = node
    const itemAdapter = source?.itemAdapter
    let value = serializedData[name]
    // Unwrap the items again, to bring the data back into its native form:
    if (itemAdapter && isArray(value)) {
      value = value.map(itemAdapter.unwrap)
    }
    // Register the sources and relations whose ids the graph serializes:
    let labels
    let referenceLabel: unknown = null
    if (source) {
      graph.addSource(dataPath, source)
    } else if (relation) {
      const { schema, hasOptions } = relation
      // Internally related data (`options.dataPath`) needs both the options
      // (for '#ref') and the value ('#id') serialized:
      const path = schema.options?.dataPath
      const relatedDataPath = path
        ? resolveDataPath(getItemDataPath(dataPath, true), path)
        : null
      graph.addRelation(dataPath, relatedDataPath, schema)
      if (
        target === 'clipboard' &&
        hasOptions &&
        !graph.isInternal(relatedDataPath)
      ) {
        labels = getRelatedLabels(
          { schema, data, name, dataPath, itemDataPath },
          value,
          options
        )
      }
    } else if (target === 'clipboard') {
      // Items that reference a record by their id hold its label instead:
      const schema = getReferenceSchema(entry)
      if (schema) {
        referenceLabel = getRelatedLabels(
          { schema, data, name, dataPath, itemDataPath },
          value,
          options
        )
      }
    }
    // Values that are excluded or that `serializeValue()` returns nothing for,
    // e.g. of virtual fields, leave out their key:
    value = propertyNodesByEntry.get(entry)?.serialize(value, entry)
    if (value === undefined) {
      delete serializedData[name]
    } else if (referenceLabel) {
      delete serializedData[name]
      Object.assign(serializedData, referenceLabel)
    } else {
      serializedData[name] = labels ?? value
    }
  }

  walkData(schema, data, {
    dataPath,
    services,
    rootData,
    sourceSchema,
    serializedData: serializedRootData,
    // Hidden values aren't sent:
    shouldSkipIrrelevant: true,
    visit,
    after
  })

  return graph.serialize(sourceSchema, serializedRootData, options)
}

// Return whether the value at `dataPath` isn't sent, as no node holds it or one
// that contains it is excluded:
export function isDataPathExcluded(
  schema: Schema,
  data: Data,
  dataPath: string,
  {
    dataPath: itemDataPath = '',
    services = null,
    rootData = data
  }: WalkOptions & { dataPath?: string } = {}
): boolean {
  // The entries of the values that contain the value, outermost first:
  const entries: DataEntry[] = []
  walkData(schema, data, {
    dataPath: itemDataPath,
    services,
    rootData,
    // Only visit the fields that contain the value. The fields of their panels
    // edit the data around them, and decide for themselves:
    shouldVisit: entry => (
      getRelativeDataPath(dataPath, entry.dataPath) !== null
    ),
    visit: entry => entries.push(entry)
  })
  const excludedEntry = entries.findLast(
    entry => entry.node.getPropertyNode(entry)?.isExcluded(entry)
  )
  if (excludedEntry) {
    // Sources with their own resource send their data themselves:
    return !excludedEntry.node.source?.hasResource
  }
  const holder = entries.at(-1)
  if (!holder) {
    return true
  }
  // Of the items of lists and objects, only the values of their forms are sent:
  const { source } = holder.node
  const relativeDataPath = getRelativeDataPath(dataPath, holder.dataPath)
  return (
    !!source?.hasForms &&
    relativeDataPath !== '' &&
    // The holder contains the value, so the path is relative to it:
    !(source.isList && /^\d+$/.test(relativeDataPath!))
  )
}

// Convert the stored values of `data` in place to the values that the
// components edit. Values are converted before the items in them are walked:
export function deserializeData(
  schema: Schema,
  data: Data,
  {
    services = null,
    dataPath = null,
    rootData = data,
    shouldVisit
  }: WalkOptions & {
    dataPath?: string | null
    shouldVisit?: (entry: DataEntry) => boolean
  } = {}
): Data {
  const visit = (entry: DataEntry) => {
    const { node, data, name } = entry
    const propertyNode = node.getPropertyNode(entry)
    if (propertyNode && name in data) {
      const value = propertyNode.deserialize(data[name], entry)
      if (value !== data[name]) {
        data[name] = value
      }
    }
  }
  return walkData(schema, data, {
    dataPath,
    services,
    rootData,
    shouldVisit,
    visit
  })
}

// Return errors like the server, `{ [dataPath]: [{ message }] }`:
export function getDataValidationErrors(
  schema: Schema,
  data: Data,
  {
    dataPath = '',
    services = null,
    rootData = data
  }: WalkOptions & { dataPath?: string } = {}
): Record<string, ValueError[]> | null {
  let errors: Record<string, ValueError[]> | null = null
  walkData(schema, data, {
    dataPath,
    services,
    rootData,
    // NOTE: Like rendering, this skips nested sections and panels whose fields
    // are all hidden, together with their own validations:
    shouldSkipIrrelevant: true,
    shouldSkipSourcesWithResource: true,
    visit: entry => {
      const valueErrors = (
        entry.node.getPropertyNode(entry)?.getValidationErrors(entry) ?? []
      )
      if (valueErrors.length > 0) {
        errors ||= {}
        // Walks with a data path give all entries one:
        errors[entry.dataPath!] = valueErrors
      }
    }
  })
  return errors
}

// Get the text of the value `name` of the item from its node in the item's
// form, also in sections and tabs:
export function getItemDisplayValue(
  sourceSchema: Schema,
  item: Data,
  name: string,
  {
    services,
    dataPath,
    context
  }: { services: Services | null; dataPath: string | null; context: Context }
): any {
  // Set by `visit()`, which TypeScript can't tell:
  let valueEntry = null as DataEntry | null
  walkData(getItemFormSchema(sourceSchema, item, context), item, {
    dataPath,
    sourceSchema,
    services,
    rootData: context.rootItem,
    shouldSkipIrrelevant: true,
    // Only the values of the item itself:
    shouldWalk: () => false,
    // Tables display many items, so check only the fields of `name`:
    shouldVisit: entry => entry.name === name,
    visit: entry => {
      valueEntry = entry
    }
  })
  const propertyNode = valueEntry?.node.getPropertyNode(valueEntry)
  return propertyNode
    ? // The node is of the visited entry:
      propertyNode.getDisplayValue(valueEntry!)
    : item[name]
}

export function getItemId(
  sourceSchema: Schema,
  item: Data
): string | undefined {
  const id = item[sourceSchema.idKey || 'id']
  return id != null ? String(id) : undefined
}

// Lists of primitives have no items that could hold an order key:
export function hasItemsNumberedByOrderKey(source: DataSource): boolean {
  return !!source.orderKey && !source.itemAdapter
}

export function updateOrder<T extends Data[]>(
  sourceSchema: { orderKey?: string | null },
  list: T,
  offset = 0
): T {
  const { orderKey } = sourceSchema
  if (orderKey) {
    for (let i = 0; i < list.length; i++) {
      list[i][orderKey] = i + offset
    }
  }
  return list
}

export function getItemUid(sourceSchema: Schema, item: Data): string {
  // Pass ids through `getUid()` too, to associate them with the item in a weak
  // map, as `serializeData()` can filter out ids still used as component keys.
  return getUid(item, item => getItemId(sourceSchema, item))
}

// Copies refer to the records outside of them by the labels of their options,
// which `toClipboard()` loads first:
function getRelatedLabels(
  entry: Pick<DataEntry, 'data' | 'name' | 'dataPath' | 'itemDataPath'> & {
    schema: Schema
  },
  value: unknown,
  { services, rootData }: WalkOptions
) {
  // Copies are made in forms, with their services:
  const options =
    services!.dataContext!.model.fields.getOptionsResolver(entry).value
  const context = SchemaContext.createForSchema(services, {
    ...entry,
    rootData
  })
  const toLabel = (value: unknown) => ({
    $label: getLabelForValue(entry.schema, options ?? [], value, context)
  })
  return isArray(value) ? value.map(toLabel) : value && toLabel(value)
}
