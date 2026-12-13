import { asArray, isString } from '@ditojs/utils'
import type { Component } from 'vue'
import type { TypeDescriptor } from '../../schema/index.ts'
import type { Schema } from '../types.ts'

export type Context = Record<string, any>

// Wrap the primitive values of a list in objects for the forms of its items to
// edit, and unwrap them again:
export interface ItemAdapter {
  // The component that edits the value shares the data path of the item:
  readonly name: string
  wrap(value: any): Record<string, any>
  unwrap(item: Record<string, any>): any
}

const typeDefaults = {
  defaultValue: null,
  defaultNested: true,
  defaultVisible: true,
  generatesLabel: true,
  alignsBelowLabels: true
}

// The members of `TypeDescriptor` that custom types may define, besides the
// ones that the public `defineType()` handles itself and dito's own:
export const publicDescriptorKeys = new Set(
  Object.keys({
    type: true,
    defaultValue: true,
    defaultNested: true,
    defaultVisible: true,
    defaultMultiple: true,
    defaultWidth: true,
    defaultExclude: true,
    ignoresMissingValue: true,
    resolvesValue: true,
    generatesLabel: true,
    hasLabel: true,
    omitsSpacing: true,
    rendersLabel: true,
    alignsBelowLabels: true,
    submitsData: true,
    hasEmbeddedForms: true,
    getOptionsDataSchema: true,
    getDisplayValue: true,
    getValidations: true,
    getProperty: true,
    setupSchema: true,
    deserializeValue: true,
    serializeValue: true
  } satisfies Record<
    Exclude<
      keyof TypeDescriptor,
      | 'component'
      | 'override'
      | 'hasSearch'
      | 'hasInputAffixes'
      | 'hasLabelButtons'
      | 'sourceType'
      | 'parseValue'
      | 'getChildSourceSchemas'
      | 'getItemAdapter'
      | 'getPanelSchema'
    >,
    true
  >)
)

const descriptorsByType: Record<string, TypeDescriptor> = {}

const unknownTypeReported: Record<string, boolean> = {}

export function defineType(descriptor: TypeDescriptor): TypeDescriptor {
  const typeDescriptor = { ...typeDefaults, ...descriptor }
  for (const type of asArray(descriptor.type)) {
    descriptorsByType[type] = typeDescriptor
  }
  return typeDescriptor
}

export function getTypes(): string[] {
  return Object.keys(descriptorsByType)
}

export function getTypeDescriptor(
  schemaOrType: Schema | string | null | undefined
): TypeDescriptor | null {
  const type = isString(schemaOrType) ? schemaOrType : schemaOrType?.type
  return descriptorsByType[type] ?? null
}

export function getTypeComponent(type: string): Component | null {
  const component = getTypeDescriptor(type)?.component ?? null
  if (!component && !unknownTypeReported[type]) {
    // Report each missing type only once, to avoid flooding the console:
    unknownTypeReported[type] = true
    throw new Error(`Unknown Dito.js component type: '${type}'`)
  }
  return component
}

export function getSourceType(
  schemaOrType: Schema | string | null | undefined
): 'list' | 'object' | null {
  return getTypeDescriptor(schemaOrType)?.sourceType ?? null
}

export function getChildSourceSchemas(schema: Schema): Schema[] {
  return getTypeDescriptor(schema)?.getChildSourceSchemas?.(schema) ?? []
}

export function getItemAdapter(schema: Schema | null): ItemAdapter | null {
  return (schema && getTypeDescriptor(schema)?.getItemAdapter?.(schema)) ?? null
}

export function getOptionsDataSchema(schema: Schema): any {
  return getTypeDescriptor(schema)?.getOptionsDataSchema?.(schema) ?? null
}
