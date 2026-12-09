import { appendDataPath } from '../data.ts'
import {
  isObject,
  isString,
  isArray,
  isFunction,
  camelize
} from '@ditojs/utils'
import { reactive, computed, toRaw, type ComputedRef } from 'vue'
import { getTypeDescriptor } from './types.ts'
import {
  findNestedSchemaComponent,
  isListSource,
  isSchema
} from './structure.ts'
import { setupForm } from './setup.ts'
import type { Context } from './types.ts'
import type { Services } from '../services.ts'
import type { Api, Data, Schema } from '../types.ts'

// The panels of a schema, with where they display their data:
export interface PanelEntry {
  schema: Schema
  dataPath: string
  componentPath: string
  tabName: string | null
  isTabSelected: (() => boolean) | null
}

// The tab that contains panels, see `getPanelEntry()`:
interface PanelTab {
  tabName: string
  isTabSelected: () => boolean
}

interface CreatedFormEntry {
  context: Context
  formWithCreatedComponents?: ComputedRef<Schema>
}

const emptySchema: Schema = {}

// The forms that `fields()` callbacks create, by callback and by data:
const formsByFieldsCallback = new WeakMap<
  (context: Context) => Record<string, Schema>,
  WeakMap<Data, CreatedFormEntry>
>()
// The forms that `getFormSchemas()` derives, created once, so that items keep
// their form and don't render again whenever their source renders:
const inlinedFormsBySchema = new WeakMap<Schema, Schema>()
const clipboardFormsByForm = new WeakMap<Schema, Schema>()

export function hasFormSchema(schema: unknown): boolean {
  return (
    isSchema(schema) && (
      isObject(schema.form || schema.forms || schema.fields) ||
      isFunction(schema.fields)
    )
  )
}

export function hasMultipleFormSchemas(schema: unknown): boolean {
  return (
    isSchema(schema) &&
    Object.keys(schema?.forms || {}).length > 1
  )
}

export function getViewFormSchema(
  schema: Schema,
  context: Context
): Schema | null {
  const { view } = schema
  const viewSchema = view && context.flattenedViews[view]
  return viewSchema
    ? // NOTE: Views can nest the view component in one of their tabs:
      findNestedSchemaComponent(viewSchema, hasFormSchema) || null
    : null
}

export function getViewSchema(schema: Schema, context: Context): Schema | null {
  return getViewFormSchema(schema, context)
    ? context.flattenedViews[schema.view]
    : null
}

export function hasViewSchema(schema: Schema, context: Context): boolean {
  return !!getViewSchema(schema, context)
}

export function getFormSchemas(
  schema: Schema,
  context?: Context | null,
  modifyForm?: (form: Schema) => Schema | null | undefined
): Record<string, Schema> {
  const viewSchema = context && getViewFormSchema(schema, context)
  if (viewSchema) {
    schema = viewSchema
  } else if (schema.view) {
    throw new Error(`Unknown view: '${schema.view}'`)
  }

  let { form, forms } = schema
  // The clipboard of lists copies the whole list, objects are their form:
  const clipboard = !isListSource(schema) && schema.clipboard
  if (!form && !forms) {
    const { type, name, compact, tabs, fields } = schema
    if (fields || tabs) {
      // Convert inlined forms to stand-alone forms. Sections are their form,
      // so it handles their events:
      form = inlinedFormsBySchema.get(toRaw(schema))
      if (!form) {
        form = {
          type: 'form',
          name,
          compact,
          tabs,
          fields,
          ...(type === 'section' && getSectionHandlers(schema))
        }
        inlinedFormsBySchema.set(toRaw(schema), form)
      }
    } else {
      return {}
    }
  }
  forms ||= { default: form }
  return Object.fromEntries(
    Object.entries<Schema>(forms).map(([type, form]) => {
      // Copy the forms that take the source's clipboard, as other schemas may
      // share them:
      if (clipboard && form.clipboard === undefined) {
        const copy = clipboardFormsByForm.get(toRaw(form))
        if (copy?.clipboard === clipboard) {
          // Only copies hold the truthy `clipboard`:
          form = copy!
        } else {
          const original = toRaw(form)
          form = { ...form, clipboard }
          clipboardFormsByForm.set(original, form)
        }
      }
      if (context && isFunction(form.fields)) {
        form = getFormWithCreatedComponents(form, context)
      }
      return [type, modifyForm?.(form) ?? form]
    })
  )
}

// Cache the forms per data, and only create new components when the data that
// the callback reads changes, so rendering and the walks of the data model
// share the same component schemas.
function getFormWithCreatedComponents(form: Schema, context: Context): Schema {
  const { item } = context
  if (!isObject(item)) {
    return createFormWithComponents(form, context)
  }
  let formsByItem = formsByFieldsCallback.get(form.fields)
  if (!formsByItem) {
    formsByItem = new WeakMap()
    formsByFieldsCallback.set(form.fields, formsByItem)
  }
  // Key by the raw item, which contexts may hand out editable:
  let entry = formsByItem.get(toRaw(item))
  if (!entry) {
    const newEntry: CreatedFormEntry = { context }
    newEntry.formWithCreatedComponents = computed(() =>
      createFormWithComponents(form, newEntry.context)
    )
    entry = newEntry
    formsByItem.set(toRaw(item), entry)
  }
  // Recreate with the latest context, as the first caller's component may have
  // been unmounted since:
  entry.context = context
  return entry.formWithCreatedComponents!.value
}

function createFormWithComponents(form: Schema, context: Context): Schema {
  // Make the form reactive, as `setupForm()` sets the defaults asynchronously:
  const formWithComponents = reactive({
    ...form,
    fields: form.fields(context)
  })
  setupForm(context.api, formWithComponents).catch(console.error)
  return formWithComponents
}

export function getItemFormSchemaFromForms(
  forms: Record<string, Schema>,
  item: Data | null | undefined
): Schema | null {
  return forms[item?.type] || forms.default || null
}

export function getItemFormSchema(
  schema: Schema,
  item: Data | null | undefined,
  context?: Context | null
): Schema {
  return (
    getItemFormSchemaFromForms(getFormSchemas(schema, context), item) ||
    emptySchema
  )
}

export function isEmptySchema(schema: Schema | null | undefined): boolean {
  return schema === emptySchema
}

export function getNamedSchemas(
  schemas: unknown,
  defaults?: Schema
): Record<string, Schema> | null {
  const toObject = <T>(array: T[], toSchema: (value: T) => Schema | null) =>
    array.length > 0
      ? array.reduce((object: Record<string, Schema>, value) => {
          const schema = toSchema(value)
          if (schema) {
            object[schema.name] = defaults ? { ...defaults, ...schema } : schema
          }
          return object
        }, {})
      : null

  return isArray(schemas)
    ? toObject(schemas, value =>
        isObject(value) ? value : { name: camelize(value, false) }
      )
    : isObject(schemas)
      ? toObject(
          Object.entries(schemas),
          ([name, value]) =>
            isObject(value)
              ? value.name === name
                ? value
                : { name, ...value }
              : isString(value)
                ? { name, label: value }
                : null
        )
      : null
}

export function getButtonSchemas(
  buttons: unknown
): Record<string, Schema> | null {
  return getNamedSchemas(buttons, { type: 'button' })
}

// Buttons with `submitsData` save the data, whatever their name:
export function hasSubmitButton(buttons: unknown): boolean {
  return Object.values(getButtonSchemas(buttons) ?? {}).some(
    button => !!getTypeDescriptor(button)?.submitsData
  )
}

// Panels of components in tabs are only displayed while their tab is selected,
// which `tab.isTabSelected()` tells:
function getPanelEntry(
  schema: Schema | null,
  dataPath: string,
  componentPath: string,
  tab: PanelTab | null
): PanelEntry | null {
  return schema
    ? {
        schema,
        dataPath,
        componentPath,
        tabName: tab?.tabName ?? null,
        isTabSelected: tab?.isTabSelected ?? null
      }
    : null
}

export function getPanelEntries(
  panelSchemas: Record<string, Schema> | null | undefined,
  dataPath: string,
  componentPath: string,
  tab: PanelTab | null = null,
  panelEntries: PanelEntry[] = []
): PanelEntry[] {
  if (panelSchemas) {
    for (const [key, schema] of Object.entries(panelSchemas)) {
      const entry = getPanelEntry(
        schema,
        appendDataPath(dataPath, key),
        appendDataPath(componentPath, key),
        tab
      )
      if (entry) {
        panelEntries.push(entry)
      }
    }
  }
  return panelEntries
}

// The type's panel, e.g. `$filters`, is addressed relative to `dataPath`, while
// the panels in `schema.panels` continue the component path of `schema`, which
// also contains the names of unnested components.
export function getAllPanelEntries(
  api: Api,
  schema: Schema,
  dataPath: string,
  dataPathComponentPath: string,
  schemaComponentPath: string,
  services: Services | null = null,
  tab: PanelTab | null = null
): PanelEntry[] {
  const panelSchema = getTypeDescriptor(schema)?.getPanelSchema?.(
    api,
    schema,
    dataPath,
    services
  )
  const panelEntries = panelSchema
    ? [
        // With a schema, there's an entry:
        getPanelEntry(
          panelSchema,
          appendDataPath(dataPath, panelSchema.name),
          appendDataPath(dataPathComponentPath, panelSchema.name),
          tab
        )!
      ]
    : []
  getPanelEntries(
    schema?.panels,
    dataPath,
    schemaComponentPath,
    tab,
    panelEntries
  )
  return panelEntries
}

function getSectionHandlers(schema: Schema): Schema {
  return Object.fromEntries(
    Object.entries(schema).filter(([key]) => /^on[A-Z]/.test(key))
  )
}
