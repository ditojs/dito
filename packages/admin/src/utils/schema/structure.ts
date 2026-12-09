import { isObject, isString } from '@ditojs/utils'
import { getTypeDescriptor, getSourceType } from './types.ts'
import type { Api, Schema } from '../types.ts'

// Return a value other than `undefined` to stop iterating and return it. The
// level is 1 for the components of `fields`:
type ComponentCallback<T> = (
  component: Schema,
  name: string,
  level: number
) => T | undefined

export function iterateSchemaComponents<T>(
  schemas: Schema[],
  callback: ComponentCallback<T>
): T | undefined {
  for (const schema of schemas) {
    if (isSingleFieldView(schema)) {
      const res = callback(schema.field, schema.name, 0)
      if (res !== undefined) {
        return res
      }
    } else if (isSchema(schema) && isObject(schema.fields)) {
      // Components of `fields()` callbacks only exist for their data:
      for (const [name, component] of Object.entries(schema.fields)) {
        // `isObject()` makes the values unknown, but fields hold schemas:
        const res = callback(component as Schema, name, 1)
        if (res !== undefined) {
          return res
        }
      }
    }
  }
}

export function iterateNestedSchemaComponents<T>(
  schema: Schema | null | undefined,
  callback: ComponentCallback<T>
): T | undefined {
  return schema
    ? iterateSchemaComponents([schema, ...getTabSchemas(schema)], callback)
    : undefined
}

export function findNestedSchemaComponent(
  schema: Schema | null | undefined,
  callback: (component: Schema) => boolean
): Schema | null {
  return (
    iterateNestedSchemaComponents(
      schema,
      component => (callback(component) ? component : undefined)
    ) ?? null
  )
}

export function someNestedSchemaComponent(
  schema: Schema | null | undefined,
  callback: (component: Schema, name: string) => boolean
): boolean {
  return (
    iterateNestedSchemaComponents(
      schema,
      (component, name) => (callback(component, name) ? true : undefined)
    ) ?? false
  )
}

export function hasNestedSchemaComponents(
  schema: Schema | null | undefined
): boolean {
  return someNestedSchemaComponent(schema, () => true)
}

export function isSchema(schema: unknown): schema is Schema {
  return isObject(schema) && isString(schema.type)
}

export function isForm(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'form'
}

export function isView(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'view'
}

export function isPage(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'page'
}

export function isTab(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'tab'
}

export function isPanel(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'panel'
}

// Panels with `schema.data`, e.g. filters, don't share their schema's data:
export function isPanelWithOwnData(schema: Schema | null): boolean {
  return isPanel(schema) && !!schema?.data
}

export function isMenu(schema: unknown): boolean {
  return isSchema(schema) && schema.type === 'menu'
}

export function getSchemaIdentifier(schema: Schema): string {
  return JSON.stringify(schema)
}

// Views and sources are routed under their names by default:
export function getSchemaPath(
  schema: Schema,
  name: string,
  api: Pick<Api, 'normalizePath'>
): string {
  return schema.path ?? api.normalizePath(name)
}

export function isSingleFieldView(schema: Schema): boolean {
  return isView(schema) && isObject(schema.field)
}

export function isCompact(schema: Schema): boolean {
  return !!schema.compact
}

export function isInlined(schema: Schema): boolean {
  return !!(schema.inlined || schema.fields)
}

// Nested components store their data under their own key in their parent's:
export function hasNestedData(schema: Schema): boolean {
  return !!(schema.nested ?? getTypeDescriptor(schema)?.defaultNested)
}

export function isLabelled(
  schema: Schema,
  generateLabels: boolean
): boolean | undefined {
  const { label } = schema
  return (
    label !== false && (
      !!label ||
      generateLabels && getTypeDescriptor(schema)?.generatesLabel
    )
  )
}

export function omitsSpacing(schema: Schema): boolean {
  return !!getTypeDescriptor(schema)?.omitsSpacing
}

export function getTabSchemas(schema: Schema | null | undefined): Schema[] {
  return schema?.tabs ? Object.values(schema.tabs) : []
}

export function getPanelSchemas(schema: Schema | null | undefined): Schema[] {
  return schema?.panels ? Object.values(schema.panels) : []
}

export function isObjectSource(
  schemaOrType: Schema | string | null | undefined
): boolean {
  return getSourceType(schemaOrType) === 'object'
}

export function isListSource(
  schemaOrType: Schema | string | null | undefined
): boolean {
  return getSourceType(schemaOrType) === 'list'
}

// The items of sources with their own resource are loaded, validated and
// submitted through their own forms, separately from the data containing them:
export function isSourceWithResource(schema: Schema): boolean {
  return !!getSourceType(schema) && !!schema.resource
}
