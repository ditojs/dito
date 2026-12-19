import {
  isArray,
  isObject,
  isString,
  asArray,
  labelize,
  normalizeDataPath,
  parseDataPath
} from '@ditojs/utils'
import { getText } from './html.ts'
import { iterateNestedSchemaComponents } from './schema/structure.ts'
import { getNamedSchemas, getFormSchemas } from './schema/lookup.ts'
import { applySchemaDefaults } from './schema/setup.ts'
import { deserializeData } from './schema/data.ts'
import type { Ref } from 'vue'
import type { Services } from './services.ts'
import type { Context } from './schema/types.ts'
import type { Api, Data, Schema } from './types.ts'

type Query = Record<string, any>

export const filterComponents: Record<
  string,
  (filter: Schema) => Record<string, Schema | null>
> = {
  'text'(filter) {
    const options = [
      { label: 'contains', value: 'contains' },
      { label: 'equals', value: 'equals' },
      { label: 'starts with', value: 'starts-with' },
      { label: 'ends with', value: 'ends-with' }
    ]
    return {
      operator: filter.operators
        ? {
            type: 'select',
            width: '2/5',
            options: isArray(filter.operators)
              ? options.filter(
                  option => filter.operators.includes(option.value)
                )
              : options,
            clearable: true
          }
        : null,
      text: {
        type: 'text',
        width: filter.operators ? '3/5' : 'fill',
        clearable: true
      }
    }
  },

  'date-range'() {
    const datetime = {
      type: 'datetime',
      width: '1/2',
      formats: {
        // Use shorter date format in date-range filters:
        date: { day: '2-digit', month: '2-digit', year: 'numeric' }
      },
      clearable: true
    }
    return { from: datetime, to: datetime }
  }
}

export function createFiltersPanel(
  api: Api,
  filters: Schema,
  query: Ref<Query>,
  services: Services | null = null
): Schema {
  const { sticky, ...filterSchemas } = filters
  // The contexts of the filters' change events are the ones of the changed
  // filters, so we keep the panel's data to apply it on changes:
  let filtersData: Data | null = null

  const applyFilters = (data: Data | null) => {
    query.value = {
      ...query.value,
      filter: formatFiltersData(panel, data),
      // Clear pagination when applying or clearing filters:
      page: undefined
    }
  }

  const createButtons = (small: boolean) => ({
    clear: {
      type: 'button',
      text: small ? null : 'Clear',
      disabled: ({ item }: Context) => (
        formatFiltersData(panel, item).length === 0
      ),
      onClick({ resetItem }: Context) {
        filtersData = resetItem()
        applyFilters(filtersData)
      }
    },

    submit: {
      type: 'submit',
      text: small ? null : 'Filter',
      visible: !small,
      onClick({ item }: Context) {
        applyFilters(item)
      }
    }
  })

  const panel: Schema = {
    type: 'panel',
    label: 'Filters',
    name: '$filters',
    disabled: false,
    sticky,

    data(): Data {
      // The query holds the values serialized, e.g. dates as strings:
      // Callbacks of the filters read the services, e.g. `api` and `user`:
      filtersData = deserializeData(
        panel,
        parseFiltersData(panel, query.value),
        { services }
      )
      return filtersData
    },

    fields: createFiltersComponents(filterSchemas),
    buttons: createButtons(false),
    panelButtons: createButtons(true),

    onChange() {
      applyFilters(filtersData)
    }
  }
  applyNestedSchemaDefaults(api, panel)
  return panel
}

export function applyNestedSchemaDefaults(api: Api, schema: Schema): void {
  // A sync version of the defaults of `setupSchemaComponents()`, for filters:
  iterateNestedSchemaComponents(schema, (component, name) => {
    applySchemaDefaults(api, component, name)
    const forms = getFormSchemas(component)
    for (const form of Object.values(forms)) {
      applyNestedSchemaDefaults(api, form)
    }
  })
}

function getDataName(filterName: string): string {
  // Prefix filter data keys with '$' to avoid conflicts with other data keys:
  return `$${filterName}`
}

// The server keys the validation errors of filters by filter name, e.g.
// `title/text`, while the panel keys the filter data by data name, `$title`:
export function getFiltersDataErrors<T>(
  errors: Record<string, T[]>
): Record<string, T[]> {
  const dataErrors: Record<string, T[]> = {}
  for (const [dataPath, errs] of Object.entries(errors)) {
    const [token, ...rest] = parseDataPath(normalizeDataPath(dataPath))
    const filtersDataPath = [
      !token || token.startsWith('$') ? token : getDataName(token),
      ...rest
    ].join('/')
    dataErrors[filtersDataPath] = [
      ...(dataErrors[filtersDataPath] ?? []),
      ...errs
    ]
  }
  return dataErrors
}

function getFilterName(dataName: string): string | null {
  return dataName.startsWith('$') ? dataName.slice(1) : null
}

function createFiltersComponents(filters: Schema): Record<string, Schema> {
  const comps: Record<string, Schema> = {}
  for (const filter of Object.values(getNamedSchemas(filters) || {})) {
    // Use the properties of default filters as the base of `form` too, so
    // things like `label` can be changed:
    const { filter: type, width, ...form } = filter
    const fields: Record<string, Schema | null> | undefined = type
      ? filterComponents[type]?.(filter)
      : filter.fields
    if (fields) {
      form.type = 'form'
      form.fields = {}
      // Convert labels to placeholders, which are text:
      for (const [key, component] of Object.entries(fields)) {
        if (component) {
          const { label } = component
          form.fields[key] = {
            ...component,
            label: false,
            placeholder: isObject(label)
              ? getText(label)
              : label || labelize(component.name || key)
          }
        }
      }
      comps[getDataName(filter.name)] = {
        label: form.label ?? labelize(filter.name),
        type: 'object',
        width,
        default: () => ({}),
        form,
        inlined: true
      }
    } else {
      throw new Error(
        `Invalid filter '${filter.name}': Unknown filter type '${type}'.`
      )
    }
  }
  return comps
}

function getComponentsForFilter(
  schema: Schema,
  dataName: string
): Record<string, Schema> | undefined {
  const component = schema.fields[dataName]
  return component?.form?.fields
}

function formatFiltersData(schema: Schema, data: Data | null): string[] {
  const filters: string[] = []
  for (const dataName in data) {
    const entry = data[dataName]
    if (entry) {
      // Map components sequence to arguments:
      // Each filter has its components:
      const args = Object.keys(getComponentsForFilter(schema, dataName)!).map(
        key => entry[key] ?? null
      )
      // Only apply filter if there are some arguments that aren't null:
      if (args.some(value => value !== null)) {
        filters.push(
          `${
            getFilterName(dataName)
          }:${
            args.map(arg => JSON.stringify(arg)).join(',')
          }`
        )
      }
    }
  }
  return filters
}

function parseFiltersData(schema: Schema, query: Query | null): Data {
  const filters: Record<string, unknown[]> = {}
  // The inverse of the `name:json` entries of `filter` that model controllers
  // read: Translate the string data from $route.query back to param lists per
  // filter:
  if (query) {
    for (const filter of asArray(query.filter)) {
      // Query values without a value, e.g. `?filter`, are `null`:
      const match = isString(filter) ? filter.match(/^(\w+):(.*)$/) : null
      if (!match) {
        console.warn(`Ignoring malformed filter: '${filter}'`)
        continue
      }
      const [, filterName, json] = match
      try {
        filters[filterName] = asArray(JSON.parse(`[${json}]`))
      } catch {}
    }
  }
  const filtersData: Data = {}
  for (const dataName in schema.fields) {
    const data: Data = {}
    // Map the params from the query back to the keys of the form components:
    // Filter data names start with `$`:
    const args = filters[getFilterName(dataName)!]
    if (args) {
      const components = getComponentsForFilter(schema, dataName)
      if (components) {
        let index = 0
        for (const key in components) {
          data[key] = args[index++]
        }
      }
    }
    filtersData[dataName] = data
  }
  return filtersData
}
