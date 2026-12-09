import { toRaw } from 'vue'
import type { DataContext } from './utils/DataContext.ts'
import type { DataModel } from './utils/DataModel.ts'
import {
  getValueAtDataPath,
  resolveDataPath,
  isFunction,
  isString,
  isArray,
  asArray
} from '@ditojs/utils'
import {
  toModelData,
  appendDataPath,
  getItemDataPath,
  getParentItemDataPath,
  getParentItem,
  getItem,
  getLastDataPathName,
  getLastDataPathIndex,
  getRelativeDataPath
} from './utils/data.ts'
import { getSchemaValue } from './utils/schema/value.ts'
import { hasNestedData } from './utils/schema/structure.ts'
import { navigate } from './utils/route.ts'
import {
  getRootData as getServicesRootData,
  getResourceUrl,
  request,
  format,
  download
} from './utils/services.ts'
import type { DataPathMatch } from './utils/schema/validation.ts'
import type {
  DownloadOptions,
  RequestOptions,
  Services
} from './utils/services.ts'
import type { Data, Resource, Schema } from './utils/types.ts'
import type { SchemaContext as PublicSchemaContext } from '../types/index.d.ts'

// The values of a context, which inherit from its services. Components pass
// their own, e.g. `isRunning`, and their services more, e.g. `submit()`:
type ContextValues = Record<string, any>

const { hasOwnProperty } = Object.prototype

// The raw context objects of the instances, which inherit from their services:
const contexts = new WeakMap<object, ContextValues>()

export default class SchemaContext implements PublicSchemaContext {
  constructor(
    services: Services | null | undefined,
    context?: ContextValues | (() => ContextValues) | null
  ) {
    const values = context
      ? isFunction(context)
        ? context()
        : { ...context }
      : {}
    values.services = services
    // `this` is always raw inside the constructor:
    contexts.set(this, Object.setPrototypeOf(values, services ?? null))
  }

  // Create the context of a component before it's rendered, e.g. for its `if`.
  static createForSchema(
    services: Services | null | undefined,
    {
      schema,
      name,
      nested = hasNestedData(schema),
      data,
      dataPath,
      itemDataPath,
      rootData,
      // Most contexts have no copies, and only a rest keeps them optional in
      // the inferred types:
      ...copies
    }: {
      schema: Schema
      name?: string | null
      nested?: boolean
      data?: Data | null
      dataPath?: string | null
      itemDataPath?: string | null
      rootData?: Data | null
      serializedData?: Data | null
      serializedRootData?: Data | null
    }
  ): SchemaContext {
    const { serializedData, serializedRootData } = copies
    // Read `value` only when it's used, so watchers only depend on it then:
    return new SchemaContext(services, () => ({
      schema,
      name,
      nested,
      data,
      dataPath,
      itemDataPath,
      rootData,
      // The copies that walks build, while they build them:
      ...(serializedData && { serializedData, serializedRootData }),
      get value() {
        return name != null ? data?.[name] : undefined
      }
    }))
  }

  createChildContext(schema: Schema, name: string): SchemaContext {
    const nested = hasNestedData(schema)
    // Contexts without a schema don't hold a value, e.g. of `DitoMenu`:
    const holdsOwnValue = !!this.schema && hasNestedData(this.schema)
    const data = getItemData(this)
    return SchemaContext.createForSchema(getServices(this), {
      schema,
      name,
      nested,
      // Items that are being created aren't part of the root data:
      data: holdsOwnValue ? data?.[this.name] : data,
      dataPath: nested ? appendDataPath(this.dataPath, name) : this.dataPath,
      itemDataPath: holdsOwnValue ? this.dataPath : this.itemDataPath,
      rootData: getRootData(this)
    })
  }

  // Override members in a copy that inherits from this context:
  extend<T extends ContextValues>(values: T): this & T {
    return Object.setPrototypeOf(values, this)
  }

  get schema() {
    return get(this, 'schema', null)
  }

  get value() {
    const object = toObject(this)
    const nested = isNested(this)
    // Type components hold their value, also while it's `undefined`, e.g. a
    // computed value that isn't written yet. Others read it from the root:
    const value =
      'value' in object
        ? object.value
        : nested
          ? getValueAtDataPath(
              getRootData(this),
              this.dataPath,
              () => undefined
            )
          : undefined
    return nested ? toEditable(this, value, () => this.dataPath) : value
  }

  get dataPath() {
    return get(this, 'dataPath', '')
  }

  // Event handlers see the data path of the schema that declares them, while
  // `dataPath` is the one of the component that emitted the event:
  get currentDataPath() {
    return get(this, 'currentDataPath', () => this.dataPath)
  }

  get name() {
    return get(this, 'name', () => getLastDataPathName(this.dataPath))
  }

  get valueIndex() {
    return getLastDataPathIndex(this.dataPath)
  }

  // Contexts that receive their item can receive its data path too, e.g. for
  // the wrappers of primitives, which aren't in the root data:
  get itemDataPath() {
    return (
      get(this, 'itemDataPath', null) ??
      getItemDataPath(this.dataPath, isNested(this))
    )
  }

  get parentItemDataPath() {
    return getParentItemDataPath(this.itemDataPath)
  }

  get itemIndex() {
    return getLastDataPathIndex(this.itemDataPath)
  }

  get parentItemIndex() {
    return getLastDataPathIndex(this.parentItemDataPath)
  }

  // NOTE: Internally we speak of `data`, the API of `item`:
  get item() {
    return toEditable(this, getItemData(this), () => this.itemDataPath)
  }

  // NOTE: `parentItem` is the closest parent that isn't an array, unlike
  // `parentData` in the server's validation, which is the closest parent.
  get parentItem() {
    const item = getParentItem(getRootData(this), this.itemDataPath) || null
    // Items in parents have a data path:
    return item !== getItemData(this)
      ? toEditable(this, item, () => this.parentItemDataPath!)
      : null
  }

  get rootItem() {
    return toEditable(this, getRootData(this), () => '')
  }

  // `serializeValue()` receives the serialized items being built:
  get serializedItem() {
    return get(this, 'serializedData', () =>
      getSerializedData(this, this.itemDataPath)
    )
  }

  get serializedRootItem() {
    return get(
      this,
      'serializedRootData',
      () => getDataContext(this)?.model.serializedRootData.value ?? null
    )
  }

  get clipboardItem() {
    return get(this, 'clipboardData', null)
  }

  get user() {
    return getAdminValue(this, 'user')
  }

  get api() {
    return getAdminValue(this, 'api')
  }

  get views() {
    return getAdminValue(this, 'views')
  }

  get flattenedViews() {
    return getAdminValue(this, 'flattenedViews')
  }

  // The text of the label of the item of the form, computed when it's read:
  get itemLabel() {
    return get(
      this,
      'itemLabel',
      () => getServices(this)?.routeContext?.itemLabel ?? null
    )
  }

  get formLabel() {
    return get(this, 'formLabel', null)
  }

  get option() {
    return get(this, 'option', undefined)
  }

  get options() {
    return get(this, 'options', undefined)
  }

  get isSelected() {
    return get(this, 'isSelected', false)
  }

  get collapsed() {
    return get(this, 'collapsed', undefined)
  }

  get searchTerm() {
    return get(this, 'searchTerm', undefined)
  }

  get error() {
    return get(this, 'error', undefined)
  }

  get wasNotified() {
    return get(this, 'wasNotified', false)
  }

  get isRunning() {
    return get(this, 'isRunning', false)
  }

  // Handlers can end the running action early, e.g. before opening a dialog:
  set isRunning(value: boolean) {
    // Set the state of components that run actions, e.g. buttons:
    const services = getServices(this)
    if (services && 'isRunning' in services) {
      services.isRunning = value
    } else {
      set(this, 'isRunning', value)
    }
  }

  get isDirty() {
    return !!getDataContext(this)?.isDirty
  }

  get isCreating() {
    return !!getDataContext(this)?.isCreating
  }

  get selectedTab() {
    const { routeContext } = getServices(this)
    return routeContext?.isForm ? routeContext.selectedTab : null
  }

  get routeQuery() {
    return getAdminContext(this).router.currentRoute.value.query
  }

  get sourceQuery() {
    return get(
      this,
      'sourceQuery',
      () => getServices(this).sourceContext?.getServerQuery() ?? null
    )
  }

  get getSchemaValue() {
    return (key: string | string[], options?: ContextValues) =>
      getSchemaValue(key, { ...options, schema: this.schema, context: this })
  }

  // Resolve data paths like `dataPath` of schemas, relative to the item:
  get getValueAt() {
    // Data that isn't there, e.g. after it was reset by code, has no value:
    return (dataPath: string) =>
      getValueAtDataPath(
        this.rootItem,
        resolveDataPath(this.itemDataPath, dataPath),
        () => undefined
      )
  }

  get request(): PublicSchemaContext['request'] {
    // `getResource()` also resolves the paths that apps pass as resources:
    return options => request(getServices(this), options as RequestOptions)
  }

  get format(): PublicSchemaContext['format'] {
    return (value, options) => format(getServices(this), value, options)
  }

  get navigate(): PublicSchemaContext['navigate'] {
    return location => navigate(getAdminContext(this).router, location)
  }

  // Reveal the fields that edit the value at `dataPath`, resolved like in
  // `getValueAt()`, and focus the first one:
  get reveal(): PublicSchemaContext['reveal'] {
    return async (dataPath, { focus = true } = {}) => {
      const dataPaths = await getDataContextFor(this, 'reveal').reveal(
        [resolveDataPath(this.itemDataPath, dataPath)],
        { focus }
      )
      return dataPaths.length > 0
    }
  }

  get getRouteUrl(): PublicSchemaContext['getRouteUrl'] {
    return location => getAdminContext(this).router.resolve(location).href
  }

  get download() {
    return (options: string | DownloadOptions) =>
      download(getServices(this), options)
  }

  // The public type allows paths as resources, which `getResource()` resolves,
  // but leaves out the `null` for resources without a URL:
  get getResourceUrl(): PublicSchemaContext['getResourceUrl'] {
    return ((resource?: Resource) => {
      const services = getServices(this)
      resource ??= services.resourceContext?.getResource()
      if (!resource) {
        throw new Error(
          'Unable to get the resource URL: There is no form or list with a ' +
          'resource.'
        )
      }
      return getResourceUrl(services, resource)
    }) as PublicSchemaContext['getResourceUrl']
  }

  get notify(): PublicSchemaContext['notify'] {
    return options => {
      getAdminContext(this).notify(options)
      set(this, 'wasNotified', true)
    }
  }

  get validate() {
    return (match?: DataPathMatch) =>
      getDataContextFor(this, 'validate').validate(resolveMatch(this, match))
  }

  get isValid() {
    return (match?: DataPathMatch) =>
      getDataContextFor(this, 'verify').verify(resolveMatch(this, match))
  }

  get getErrors() {
    return (match?: DataPathMatch) =>
      getDataContextFor(this, 'get the errors').getErrors(
        resolveMatch(this, match)
      )
  }

  get clearErrors() {
    return (match?: DataPathMatch) =>
      getDataContextFor(this, 'clear the errors').clearErrors(
        resolveMatch(this, match)
      )
  }

  get markDirty() {
    return () => getDataContextFor(this, 'mark the data dirty').markEdited()
  }

  get resetItem() {
    return (data: Data = {}) =>
      getDataContextFor(this, 'reset the item').resetItem(toModelData(data))
  }

  get mergeItem() {
    return (data: Data) =>
      getDataContextFor(this, 'merge the item').mergeItem(toModelData(data))
  }

  get submit() {
    return (options?: Parameters<PublicSchemaContext['submit']>[0]) => {
      const { submit, dataContext } = getServices(this)
      if (submit) {
        return submit(options)
      } else if (dataContext?.submit) {
        // Outside of buttons, forms submit with their submit button:
        return dataContext.submit(null, options)
      } else {
        throw new Error(
          'Unable to submit: There is no button of a form or source.'
        )
      }
    }
  }

  // Reload the items of the list or object that the component is or is in:
  get reload() {
    return async () => {
      const { sourceContext } = getServices(this)
      if (!sourceContext) {
        throw new Error('Unable to reload: There is no list or object.')
      }
      await sourceContext.reload()
    }
  }

  get closeForm() {
    return () => {
      const { routeContext } = getServices(this)
      if (!routeContext?.isForm) {
        throw new Error('Unable to close the form: There is no form.')
      }
      return routeContext.close()
    }
  }

  get showDialog(): PublicSchemaContext['showDialog'] {
    return options => getAdminContext(this).showDialog(options)
  }

  get confirm(): PublicSchemaContext['confirm'] {
    return (message, options) => getAdminContext(this).confirm(message, options)
  }

  get prompt(): PublicSchemaContext['prompt'] {
    return (message, options) => getAdminContext(this).prompt(message, options)
  }

  get alert(): PublicSchemaContext['alert'] {
    return (message, options) => getAdminContext(this).alert(message, options)
  }

  get closeDialog(): PublicSchemaContext['closeDialog'] {
    return value => {
      const closeDialog = getDataContext(this)?.closeDialog
      if (!closeDialog) {
        throw new Error('Unable to close the dialog: There is no dialog.')
      }
      closeDialog(value)
    }
  }
}

// Whether the context describes the value at `dataPath`, under its name:
function isNested(context: SchemaContext): boolean {
  return get(context, 'nested', false)
}

// The data of the context, which its getters hand out editable:
function getItemData(context: SchemaContext) {
  return get(
    context,
    'data',
    () => getItem(getRootData(context), context.itemDataPath) || null
  )
}

function getRootData(context: SchemaContext) {
  return get(context, 'rootData', () => {
    const services = getServices(context)
    return services ? getServicesRootData(services) : null
  })
}

// Hand out the data of the data model editable, so that writes of app code
// through it are edits, see `DataModel.toEditable()`. Its objects keep their
// identity in all contexts of the model:
function toEditable<T>(
  context: SchemaContext,
  value: T,
  getDataPath: () => string
): T {
  const model = getDataContext(context)?.model
  return model ? model.toEditable(value, getDataPath) : value
}

// Contexts without services, e.g. of tests, have `null`:
function getServices(context: SchemaContext): any {
  return toObject(context).services
}

function getAdminContext(context: SchemaContext) {
  return getServices(context).adminContext
}

// Contexts may override the admin's members, and lack services:
function getAdminValue(context: SchemaContext, key: string): any {
  return get(
    context,
    key,
    () => getServices(context)?.adminContext?.[key] ?? null
  )
}

function getDataContext(context: SchemaContext): DataContext | null {
  return getServices(context)?.dataContext ?? null
}

// Components outside of views, forms, dialogs and panels, e.g. menus, have no
// data to act on:
function getDataContextFor(
  context: SchemaContext,
  action: string
): DataContext {
  const dataContext = getDataContext(context)
  if (!dataContext) {
    throw new Error(`Unable to ${action}: There is no data.`)
  }
  return dataContext
}

// Resolve the data paths in `match` relative to the item. Regular expressions
// and functions match the absolute data paths:
function resolveMatch(
  context: SchemaContext,
  match: DataPathMatch | undefined
): DataPathMatch | undefined {
  return isString(match) || isArray(match)
    ? asArray(match).map(path => resolveDataPath(context.itemDataPath, path))
    : match
}

// Find the model that holds `dataPath`, in its own data or its parent's:
function getSerializedData(
  context: SchemaContext,
  dataPath: string
): Data | null {
  let dataModel: DataModel | null | undefined = getDataContext(context)?.model
  let path: string | null = null
  while (dataModel) {
    path = getRelativeDataPath(dataPath, dataModel.dataPath)
    if (path !== null) break
    dataModel = dataModel.parent
  }
  // Only the model that holds the path ends the loop, with its relative path:
  return dataModel
    ? getItem(dataModel.serializedData.value, path!) || null
    : null
}

function toObject(context: SchemaContext): ContextValues {
  const rawStart = toRaw(context)
  let raw = rawStart
  let object
  // Find the context object of extended contexts in their prototype chain:
  do {
    object = contexts.get(raw)
    if (object) break
    raw = Object.getPrototypeOf(raw)
  } while (raw)
  if (object && raw !== rawStart) {
    contexts.set(rawStart, object) // Don't search for it again.
  }
  // Instances always have their context object:
  return object!
}

// The values of contexts are of any type:
function get(context: SchemaContext, key: string, defaultValue?: unknown): any {
  const object = toObject(context)
  const value = key in object ? object[key] : undefined
  // Keys explicitly set to `undefined` return it, instead of the default:
  return value !== undefined || hasOwnProperty.call(object, key)
    ? value
    : isFunction(defaultValue)
      ? defaultValue()
      : defaultValue
}

function set(context: SchemaContext, key: string, value: unknown): void {
  // An assignment would change the services that the object inherits from:
  Object.defineProperty(toObject(context), key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  })
}
