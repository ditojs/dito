import {
  isFunction,
  isDate,
  isString,
  pickBy,
  formatPlainDate
} from '@ditojs/utils'
import { computed, toRaw, type ComputedRef } from 'vue'
import SchemaContext from '../../SchemaContext.ts'
import { convertToDate, convertTimeToDate, formatTime } from '../date.ts'
import { createReference } from '../data.ts'
import {
  getStoredFiles,
  getUploadLimits,
  type UploadLimits
} from '../upload.ts'
import {
  getTypeDescriptor,
  getChildSourceSchemas,
  getItemAdapter
} from './types.ts'
import {
  iterateNestedSchemaComponents,
  hasNestedData,
  isPanelWithOwnData,
  isSourceWithResource
} from './structure.ts'
import { getFormSchemas, getViewFormSchema } from './lookup.ts'
import {
  getSchemaValue,
  getEditedValue,
  resolveValue,
  callOrLog
} from './value.ts'
import {
  getValueValidationErrors,
  validatorsByFormat,
  type Validations
} from './validation.ts'
import { getRelateKey } from './options.ts'
import type { Context, ItemAdapter } from './types.ts'
import type {
  DataEntry,
  DataNode,
  DataRelation,
  DataSource,
  ItemForms,
  RecordedSchema
} from './walk.ts'
import type { Services } from '../services.ts'
import type { TypeDescriptor } from '../../schema/index.ts'
import type { Schema } from '../types.ts'

// The fields that the keywords of derived properties came from, and the field
// of the type's hooks under `typeKey`:
type FieldsByKey = Record<string | symbol, Schema>

// The values that callbacks see instead of the entry's value:
type Values = Record<string, any>

// The entries of the values that properties describe, also of values that no
// walk visits, e.g. of widgets:
export type PropertyEntry = Pick<
  DataEntry,
  'data' | 'name' | 'dataPath' | 'rootData' | 'services'
> &
  Partial<
    Pick<DataEntry, 'itemDataPath' | 'serializedData' | 'serializedRootData'>
  >

interface DefaultValueOptions {
  shouldSetDefaultsOfComputedValues?: boolean
}

interface CachedNode<T extends PropertyNode | null> {
  propertyNode: T
  isPerEntry: boolean
}

// The limits of strings and arrays, named and applied as on the server:
const limitKeys = ['minLength', 'maxLength', 'pattern', 'minItems', 'maxItems']

// The keywords that written properties validate with the validators of the
// same names:
const validatedKeys = [
  'required',
  ...limitKeys,
  'minimum',
  'maximum',
  'range',
  'decimals'
]

const dateTypes = new Set(['date', 'datetime', 'timestamp'])
// Passwords are strings that are left out until they change:
const stringTypes = new Set(['string', 'password'])

// The keywords that fields may hold as callbacks, which the properties of their
// nodes keep, to be resolved per entry:
const callbackKeys = [
  ...validatedKeys,
  'nullable',
  'default',
  'exclude',
  'trim'
]

// The key in `fieldsByKey` of the field whose type's hooks a derived property
// runs, without a name in properties:
const typeKey = Symbol('type')

// The nodes of written properties and of the properties of fields by schema
// and name, as several names may share a schema, computed so that fields get
// new ones once `setupForm()` changes them. Fields whose types read callbacks
// to derive their property derive it per entry:
const nodesBySchema = new WeakMap<
  Schema,
  Map<string, ComputedRef<CachedNode<PropertyNode | null>>>
>()

// The data of a value by its property, whose keywords may be functions of the
// entry's context, e.g. `required` or `default`. Properties derived from fields
// resolve each keyword with the context of the field in `fieldsByKey` that it
// came from:
export class PropertyNode {
  name: string
  property: Schema
  fieldsByKey: FieldsByKey | null
  #type: TypeDescriptor | null

  constructor(
    name: string,
    property: Schema,
    fieldsByKey: FieldsByKey | null = null
  ) {
    this.name = name
    this.property = property
    this.fieldsByKey = fieldsByKey
    this.#type = getTypeDescriptor(fieldsByKey?.[typeKey])
  }

  getValidationErrors(entry: PropertyEntry): { message: string }[] {
    const { property } = this
    const get = (key: string) => this.#get(key, entry)
    // The validations of the field's type come first, as for fields, and win
    // over the keywords. Its range holds both limits:
    const validations: Validations = {
      ...this.#type?.getValidations?.(this.#createContext(entry, typeKey))
    }
    const isValidatedByType = (key: string) => (
      key in validations ||
      !!validations.range && (key === 'minimum' || key === 'maximum')
    )
    for (const key of validatedKeys) {
      const setting = get(key)
      if (setting != null && setting !== false && !isValidatedByType(key)) {
        validations[key] = setting
      }
    }
    // Empty arrays are values, required arrays need one item, unless they set
    // their own `minItems`:
    if (
      property.type === 'array' &&
      property.minItems === undefined &&
      get('required')
    ) {
      validations.minItems ??= 1
    }
    if (property.type === 'integer') {
      validations.integer = true
    } else if (dateTypes.has(property.type)) {
      validations.date = true
    } else if (property.type === 'password') {
      // `required` accepts unchanged passwords:
      validations.password = true
    }
    // The types of fields validate their formats, and fields keep values that
    // have no option, so only written properties validate `format` and `enum`:
    if (!this.fieldsByKey) {
      const format = get('format')
      if (format) {
        validations[validatorsByFormat[format]] = true
      }
      const values = get('enum')
      if (values) {
        validations.enum = (value: unknown) => values.includes(value)
      }
    }
    if (property.validate) {
      const context = this.#createContext(entry, 'validate')
      validations.validate = (value: unknown) =>
        property.validate(context.extend({ value }))
    }
    // Fields validate the value as they edit it, written properties the stored
    // one, as the server does:
    const value = entry.data[entry.name]
    const field = this.fieldsByKey?.[typeKey]
    return getValueValidationErrors(
      field
        ? getEditedValue(field, value, () =>
            this.#createContext(entry, typeKey)
          )
        : value,
      validations
    )
  }

  // The data model records the value for its computes, derived properties by
  // the field of `computeValue()`:
  getRecordedSchema(): RecordedSchema | null {
    const { name, property } = this
    const field = this.fieldsByKey?.computeValue
    return field
      ? { schema: field, form: { fields: { [name]: field } } }
      : property.computeValue
        ? { schema: property, form: { properties: { [name]: property } } }
        : null
  }

  // Unchanged passwords stay missing. The data model writes computed values
  // with their defaults:
  shouldSetDefaultValue(
    entry: PropertyEntry,
    { shouldSetDefaultsOfComputedValues = true }: DefaultValueOptions = {}
  ): boolean {
    return (
      this.#isMissing(entry) &&
      (shouldSetDefaultsOfComputedValues || !this.property.computeValue) &&
      this.property.type !== 'password' &&
      !this.#ignoresMissingValue(entry)
    )
  }

  // Types of fields may leave missing values out, per entry:
  #ignoresMissingValue(entry: PropertyEntry): boolean {
    const ignoresMissingValue = this.#type?.ignoresMissingValue
    return isFunction(ignoresMissingValue)
      ? ignoresMissingValue(this.#createContext(entry, typeKey))
      : !!ignoresMissingValue
  }

  // Values are missing without their key, and as `null` in typed properties
  // unless `nullable`:
  #isMissing(entry: PropertyEntry): boolean {
    const { data, name } = entry
    return (
      !(name in data) || (
        data[name] === null &&
        !!this.property.type &&
        !this.#get('nullable', entry)
      )
    )
  }

  // Types without values, e.g. buttons, get no key, like in the data of items
  // that `computeValue()` returns:
  setDefaultValue(entry: PropertyEntry, options?: DefaultValueOptions): void {
    if (this.shouldSetDefaultValue(entry, options)) {
      const value = this.getDefaultValue(entry)
      if (value !== undefined) {
        entry.data[entry.name] = value
      }
    }
  }

  getDefaultValue(entry: PropertyEntry): any {
    const { default: def } = this.property
    return def !== undefined
      ? resolveValue(def, () => this.#createContext(entry, 'default'))
      : this.getEmptyValue(entry)
  }

  getEmptyValue(entry: PropertyEntry): any {
    return this.#get('nullable', entry)
      ? null
      : getPropertyEmptyValue(this.property)
  }

  // Keep the values that are there, also `null`, and give missing values their
  // default:
  getValueOrDefault(entry: PropertyEntry): any {
    const { data, name } = entry
    return name in data || !this.shouldSetDefaultValue(entry)
      ? data[name]
      : this.getDefaultValue(entry)
  }

  deserialize(value: any, entry: PropertyEntry): any {
    const { property } = this
    if (dateTypes.has(property.type)) {
      value = convertToDate(value)
    } else if (this.#get('format', entry) === 'time') {
      // `DitoTimeField` edits times as `Date` objects too:
      value = convertTimeToDate(value)
    }
    return this.#callValueHooks('deserializeValue', value, entry)
  }

  // Excluded values aren't sent, and `exclude()` sees the serialized value:
  serialize(value: any, entry: PropertyEntry): any {
    value = this.#callValueHooks(
      'serializeValue',
      this.#convertValue(value, entry),
      entry
    )
    return value === undefined || this.isExcluded(entry, { value })
      ? undefined
      : value
  }

  // Computed properties are stored by the server, which doesn't accept them:
  isExcluded(entry: PropertyEntry, values: Values | null = null): boolean {
    return !!(
      this.#get('exclude', entry, values) ||
      this.#get('computed', entry, values)
    )
  }

  // Written assets have no limits, their widgets check them. Upload fields
  // hold their own:
  getUploadLimits(entry: PropertyEntry): UploadLimits | null {
    const { type, items } = this.property
    const field = this.fieldsByKey?.[typeKey]
    return type === 'asset' || items?.type === 'asset'
      ? field
        ? getUploadLimits(field, this.#createContext(entry, typeKey))
        : { extensions: undefined, maxSize: undefined }
      : null
  }

  // Show dates and times in the formats of the admin, like their widgets, and
  // the values of fields as their types display them:
  getDisplayValue(entry: PropertyEntry): any {
    const { type } = this.property
    const value = entry.data[entry.name]
    const isTime = this.#get('format', entry) === 'time'
    return this.#type?.getDisplayValue
      ? this.#type.getDisplayValue(this.#createContext(entry, typeKey))
      : isDate(value) && (dateTypes.has(type) || isTime)
        ? this.#createContext(entry).format(value, {
            date: !isTime,
            time: type !== 'date'
          })
        : value
  }

  // The hooks of the field's type run before the property's own, as for
  // fields:
  #callValueHooks(
    key: 'serializeValue' | 'deserializeValue',
    value: any,
    entry: PropertyEntry
  ): any {
    for (const [hookKey, convert] of [
      [typeKey, this.#type?.[key]],
      [key, this.property[key]]
    ] as const) {
      if (convert) {
        value = convert(this.#createContext(entry, hookKey, { value }))
      }
    }
    return value
  }

  // Convert values by their type, like the types of fields do:
  #convertValue(value: any, entry: PropertyEntry): any {
    const { type } = this.property
    const relateKey = getRelateKey(this.property)
    if (relateKey) {
      return createReference(value, relateKey)
    } else if (isDate(value) && dateTypes.has(type)) {
      // Send plain dates, so they can't shift to another day through time
      // zones:
      return type === 'date' ? formatPlainDate(value) : value.toISOString()
    } else if (isDate(value) && this.#get('format', entry) === 'time') {
      return formatTime(value)
    } else if (type === 'asset') {
      // Send the stored file as upload fields do, else `null`:
      return getStoredFiles(value)[0] || null
    } else if (stringTypes.has(type) && isString(value)) {
      value = this.#get('trim', entry) ? value.trim() : value
      // Empty strings can be the values of options:
      const hasOptions = !!(
        this.property.enum ||
        this.#type?.getOptionsDataSchema
      )
      return value === '' && !hasOptions && this.#get('nullable', entry)
        ? null
        : value
    }
    return value
  }

  #get(key: string, entry: PropertyEntry, values: Values | null = null): any {
    const { property } = this
    return getSchemaValue(key, {
      schema: property,
      // Only callbacks need a context:
      context: isFunction(property[key])
        ? this.#createContext(entry, key, values)
        : null
    })
  }

  #createContext(
    entry: PropertyEntry,
    key: string | symbol | null = null,
    values: Values | null = null
  ) {
    const schema = (
      (key !== null ? this.fieldsByKey?.[key] : null) ??
      this.property
    )
    return createValueContext(schema, entry, values)
  }
}

// Written properties, the nodes of a form's data that walks visit, with the
// forms of the items that they hold:
export class WrittenPropertyNode extends PropertyNode implements DataNode {
  source: DataSource | null
  relation: DataRelation | null
  #itemForms: ItemForms[]

  constructor(name: string, property: Schema) {
    super(name, property)
    this.source = getPropertySource(property)
    // Properties have no options, so copies keep the ids of their relations:
    this.relation = property.relate
      ? { schema: property, hasOptions: false }
      : null
    // The forms of the items by their `type`:
    this.#itemForms = this.source
      ? [
          {
            forms: property.forms ?? {
              default: property.items
                ? getArrayItemForm(property.items).form
                : { properties: property.properties }
            },
            childSourceSchemas: []
          }
        ]
      : []
  }

  // Like for fields, an `if` that fails counts as relevant:
  isRelevant(entry: PropertyEntry): boolean {
    return callOrLog(
      () =>
        getSchemaValue('if', {
          type: Boolean,
          schema: this.property,
          context: createValueContext(this.property, entry),
          default: true
        }),
      true
    )
  }

  getRelevantNode(entry: PropertyEntry): WrittenPropertyNode | null {
    return this.isRelevant(entry) ? this : null
  }

  getPropertyNode(): WrittenPropertyNode {
    return this
  }

  getItemForms(): ItemForms[] {
    return this.#itemForms
  }
}

export function createPropertyNodes(
  properties: Record<string, Schema>
): Map<string, WrittenPropertyNode> {
  return new Map(
    Object.entries(properties).map(([name, property]) => [
      name,
      getPropertyNode(name, property)
    ])
  )
}

export function getPropertyNode(
  name: string,
  property: Schema
): WrittenPropertyNode {
  return getCachedNode(property, name, () => ({
    propertyNode: new WrittenPropertyNode(name, property),
    isPerEntry: false
  })).propertyNode
}

// The node of the property of a field, `null` for types without a value:
export function getFieldPropertyNode(
  field: Schema,
  name: string,
  entry: PropertyEntry
): PropertyNode | null {
  const { propertyNode, isPerEntry } = getStaticFieldNode(
    field,
    name,
    entry.services
  )
  if (isPerEntry) {
    const context = createValueContext(field, entry)
    const property = getTypeProperty(field, context, callback =>
      callback(context)
    )
    return createFieldPropertyNode(field, name, property, context)
  } else {
    return propertyNode
  }
}

export function isPropertyPerEntry(
  field: Schema,
  name: string,
  services: Services | null
): boolean {
  return getStaticFieldNode(field, name, services).isPerEntry
}

// Derive the property once per field, without the entry's data. If its type
// reads callbacks, the property depends on the entry:
function getStaticFieldNode(
  field: Schema,
  name: string,
  services: Services | null
): CachedNode<PropertyNode | null> {
  return getCachedNode(field, name, () => {
    const context = SchemaContext.createForSchema(services, {
      schema: field,
      name
    })
    let isPerEntry = false
    const property = getTypeProperty(field, context, () => {
      isPerEntry = true
    })
    return {
      propertyNode: isPerEntry
        ? null
        : createFieldPropertyNode(field, name, property, context),
      isPerEntry
    }
  })
}

// Merge the properties of several fields of a value: each keyword comes from
// the first field that sets it, in form order, also to a value that leaves it
// out, e.g. `nullable: false`, else from the first one that derives it:
export function mergePropertyNodes(
  name: string,
  fieldPropertyNodes: (PropertyNode | null)[]
): PropertyNode | null {
  // Nodes of fields know their fields:
  const propertyNodes = fieldPropertyNodes.filter(
    (
      propertyNode
    ): propertyNode is PropertyNode & { fieldsByKey: FieldsByKey } =>
      !!propertyNode
  )
  if (propertyNodes.length > 1) {
    const property: Schema = {}
    const fieldsByKey: FieldsByKey = {}
    // The keys include `typeKey`, which no schema holds, so it reads like any
    // missing key:
    const keys = new Set(
      propertyNodes.flatMap(
        ({ fieldsByKey }) => Reflect.ownKeys(fieldsByKey) as string[]
      )
    )
    for (const key of keys) {
      // A node holds each key:
      const propertyNode = (
        propertyNodes.find(
          ({ fieldsByKey }) => fieldsByKey[typeKey][key] !== undefined
        ) ??
        propertyNodes.find(({ fieldsByKey }) => key in fieldsByKey)
      )!
      if (key in propertyNode.property) {
        property[key] = propertyNode.property[key]
      }
      fieldsByKey[key] = propertyNode.fieldsByKey[key]
    }
    return new PropertyNode(name, property, fieldsByKey)
  } else {
    return propertyNodes[0] ?? null
  }
}

// Describe the data of the form's fields as the `properties` of server models:
export function getFormProperties(
  schema: Schema,
  context: Context
): Record<string, Schema> {
  const properties: Record<string, Schema> = {}
  const addProperty = (field: Schema, name: string) => {
    if (hasNestedData(field)) {
      // Sources with their own resource hold no data of the form:
      const property = isSourceWithResource(field)
        ? null
        : getFieldProperty(field, name, context)
      if (property) {
        properties[name] = property
      }
      // Their panels edit the data that contains them, unless they have own:
      for (const [name, panel] of Object.entries<Schema>(field.panels || {})) {
        if (!isPanelWithOwnData(panel)) {
          addProperty(panel, name)
        }
      }
    } else {
      // Unnested components share the data of the form, e.g. sections:
      iterateNestedSchemaComponents(field, addProperty)
    }
  }
  iterateNestedSchemaComponents(schema, addProperty)
  return properties
}

// Describe the items of sources and nested sections. The fields of `fields()`
// callbacks depend on the entry, so their items remain undescribed. Forms may
// contain themselves, e.g. in lists of blocks, so describe their properties
// only when read:
export function getItemProperty(
  schema: Schema,
  context: Context
): Schema | null {
  const forms = getFormSchemas(getViewFormSchema(schema, context) ?? schema)
  const entries = Object.entries(forms)
  if (
    entries.length > 0 &&
    !entries.some(([, form]) => isFunction(form.fields))
  ) {
    const getProperties = (
      form: Schema
    ): Record<string, Schema | null | undefined> => {
      if (form.properties) {
        return form.properties
      }
      const properties: Record<string, Schema | null | undefined> =
        getFormProperties(form, context)
      // The children of trees are sources of the items:
      for (const child of getChildSourceSchemas(schema)) {
        properties[child.name] ??= getFieldProperty(child, child.name, context)
      }
      return properties
    }
    const itemAdapter = getItemAdapter(schema)
    // Items of several forms hold the name of their form in `type`:
    return entries.length === 1 && forms.default
      ? itemAdapter
        ? (getProperties(forms.default)[itemAdapter.name] ?? null)
        : {
            type: 'object',
            get properties() {
              return getProperties(forms.default)
            }
          }
      : {
          type: 'object',
          variants: Object.fromEntries(
            entries.map(([type, form]) => [
              type,
              {
                get properties() {
                  return getProperties(form)
                }
              }
            ])
          )
        }
  } else {
    return null
  }
}

// The data keywords of fields that all types share, as properties hold them.
// Validation resolves their callbacks with the entry's context:
export function getDataKeywords(schema: Schema, context: Context): Schema {
  const keywords: Schema = {}
  for (const key of limitKeys) {
    const setting = getSchemaValue(key, { schema, context })
    if (setting != null) {
      keywords[key] = setting
    }
  }
  if (getSchemaValue('required', { type: Boolean, schema, context })) {
    keywords.required = true
  }
  return keywords
}

function getFieldProperty(
  field: Schema,
  name: string,
  formContext: Context
): Schema | null | undefined {
  if (getTypeDescriptor(field)?.getProperty) {
    const context = formContext.createChildContext(field, name)
    return completeProperty(field, getTypeProperty(field, context), context)
  }
}

// The property that the field's type derives, `null` for types without a
// value, e.g. buttons, unless the field declares validation, and `{}` for types
// without `getProperty()`, which hold any value. Callbacks depend on the entry,
// so `getProperty()` reads them through `readCallback()`:
function getTypeProperty(
  field: Schema,
  context: SchemaContext,
  readCallback: (callback: (context: Context) => unknown) => unknown = () =>
    undefined
): Schema | null {
  const descriptor = getTypeDescriptor(field)
  const getValue = (
    target: Record<string | symbol, any>,
    key: string | symbol
  ) => {
    const value = target[key]
    return isFunction(value) ? readCallback(value) : value
  }
  const property = descriptor?.getProperty
    ? descriptor.getProperty(
        new Proxy(field, {
          get: getValue,
          has: (target, key) => getValue(target, key) !== undefined
        }),
        context
      )
    : descriptor?.defaultValue !== undefined
      ? {}
      : null
  const isValidated = (
    !!descriptor &&
    [...validatedKeys, 'validate'].some(key => field[key] != null)
  )
  return property ?? (isValidated ? {} : null)
}

// Complete the property of the field's type with what nodes of fields resolve
// per entry: callbacks, value hooks and the type's own hooks:
function createFieldPropertyNode(
  field: Schema,
  name: string,
  property: Schema | null,
  context: Context
): PropertyNode | null {
  property = completeProperty(field, property, context)
  if (property) {
    const {
      trim,
      relate,
      // Only fields of known types have properties:
      exclude = getTypeDescriptor(field)!.defaultExclude
    } = getStaticSchema(field)
    const { validate, computeValue, serializeValue, deserializeValue } = field
    Object.assign(
      property,
      pickBy(
        {
          trim,
          relate,
          exclude,
          validate,
          computeValue,
          serializeValue,
          deserializeValue
        },
        value => value !== undefined
      )
    )
    for (const key of callbackKeys) {
      if (isFunction(field[key])) {
        property[key] = field[key]
      }
    }
    return new PropertyNode(
      name,
      property,
      Object.fromEntries(
        [...Object.keys(property), typeKey].map(key => [key, field])
      )
    )
  } else {
    return null
  }
}

// Add the field's data keywords and its default, without its callbacks:
function completeProperty(
  field: Schema,
  property: Schema | null,
  context: Context
): Schema | null {
  if (property) {
    const schema = getStaticSchema(field)
    Object.assign(property, getDataKeywords(schema, context))
    // Fields with `nullable: false` hold the empty value of their property's
    // type instead of `null`, e.g. `''` for strings:
    const typeDefaultValue = getTypeDefaultValue(schema, context)
    const emptyValue =
      typeDefaultValue === null && schema.nullable === false
        ? getPropertyEmptyValue(property)
        : typeDefaultValue
    // Default callbacks depend on the entry too:
    const value = isFunction(field.default)
      ? undefined
      : schema.default !== undefined
        ? resolveValue(schema.default, context)
        : emptyValue
    // Defaults of `null` keep `null`. Properties without a type accept it
    // already:
    if (property.type && (emptyValue === null || value === null)) {
      property.nullable = true
    }
    if (value != null) {
      property.default = value
    }
  }
  return property
}

// Types define the defaults of their values, as items can be created without
// their components, e.g. in nested forms:
function getTypeDefaultValue(schema: Schema, context: Context): any {
  return resolveValue(getTypeDescriptor(schema)?.defaultValue, context)
}

function getStaticSchema(field: Schema): Schema {
  return Object.fromEntries(
    Object.entries(field).filter(([, value]) => !isFunction(value))
  )
}

// Values that hold items, of arrays or objects with properties. Relations hold
// references, not items:
function getPropertySource(property: Schema): DataSource | null {
  const { type, properties, items, forms, idKey, orderKey, relate } = property
  return !relate && (type === 'array' || properties)
    ? {
        isList: type === 'array',
        hasForms: true,
        idKey: idKey || 'id',
        orderKey: orderKey ?? null,
        hasItemTypes: Object.keys(forms ?? {}).length > 1,
        hasResource: false,
        hasSubmitButton: false,
        itemAdapter: items ? getArrayItemForm(items).itemAdapter : null
      }
    : null
}

// Arrays of objects hold the items of their form, arrays of primitives hold
// values that the walk wraps as the value of their form:
export function getArrayItemForm(items: Schema): {
  form: Schema
  itemAdapter: ItemAdapter | null
} {
  return items.properties
    ? { form: items, itemAdapter: null }
    : {
        form: { properties: { [primitiveItemAdapter.name]: items } },
        itemAdapter: primitiveItemAdapter
      }
}

const primitiveItemAdapter: ItemAdapter = {
  name: 'value',
  wrap: value => ({ value }),
  unwrap: item => item.value
}

// The empty values of the server's types, for values that aren't `nullable`.
// Values without a type have none, and stay missing:
function getPropertyEmptyValue({ type, properties }: Schema): any {
  return properties
    ? {}
    : type
      ? stringTypes.has(type)
        ? ''
        : type === 'boolean'
          ? false
          : type === 'array'
            ? []
            : null
      : undefined
}

function getCachedNode<T extends PropertyNode | null>(
  schema: Schema,
  name: string,
  createNode: () => CachedNode<T>
): CachedNode<T> {
  let nodesByName = nodesBySchema.get(toRaw(schema))
  if (!nodesByName) {
    nodesByName = new Map()
    nodesBySchema.set(toRaw(schema), nodesByName)
  }
  let node = nodesByName.get(name)
  if (!node) {
    node = computed(createNode)
    nodesByName.set(name, node)
  }
  // Each schema's nodes are created by the same kind of caller:
  return node.value as CachedNode<T>
}

// The contexts of the value, also of the hooks that convert it:
function createValueContext(
  schema: Schema,
  entry: PropertyEntry,
  values: Values | null = null
) {
  const {
    data,
    name,
    dataPath,
    itemDataPath,
    rootData,
    serializedData,
    serializedRootData,
    services
  } = entry
  return new SchemaContext(services, {
    schema,
    name,
    nested: true,
    data,
    dataPath,
    itemDataPath,
    rootData,
    // The copies that walks build, while they build them:
    ...(serializedData && { serializedData, serializedRootData }),
    ...(values ?? {
      get value() {
        return data[name]
      }
    })
  })
}
