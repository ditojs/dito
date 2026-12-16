import { asArray } from '@ditojs/utils'
import DitoAdmin from './DitoAdmin.ts'
import {
  defineType as defineTypeDescriptor,
  getTypes,
  publicDescriptorKeys
} from './utils/schema/types.ts'
import { wrapCustomComponent } from './types/DitoComponentType.vue'
import type { ComponentOptions } from 'vue'
import type { TypeDescriptor } from './schema/index.ts'

export { DitoAdmin }
// Layouts place their components with `DitoSchemaField` and `DitoPane`:
export { default as DitoSchemaField } from './components/DitoSchemaField.vue'
export { default as DitoPane } from './components/DitoPane.vue'
export { useDitoContext } from './composables/useDitoContext.ts'
// Components set up forms of their own, which `DitoSchemaForm` renders:
export { useDitoForm } from './composables/useDitoForm.ts'
export { default as DitoSchemaForm } from './components/DitoSchemaForm.vue'
// Layouts of forms with `properties` edit them by name with widgets:
export {
  DitoTextField,
  DitoTextareaField,
  DitoNumberField,
  DitoSliderField,
  DitoProgressField,
  DitoSwitchField,
  DitoCheckboxField,
  DitoSelectField,
  DitoRadioField,
  DitoCheckboxesField,
  DitoMultiselectField,
  DitoDateField,
  DitoTimeField,
  DitoDateTimeField,
  DitoColorField,
  DitoCodeField,
  DitoMarkupField,
  DitoUploadField,
  DitoListField,
  DitoObjectField,
  DitoTreeListField,
  DitoTreeLevel,
  DitoCustomField
} from './components/widgets.ts'
export { default as DitoSection } from './components/DitoSection.vue'
export { defineView, defineForm, defineField } from './schema/define.ts'
export type * from './schema/index.ts'
export default DitoAdmin

// The keys of 3.x and what replaces them:
const replacedDescriptorKeys: Record<string, string> = {
  excludeValue: 'defaultExclude',
  generateLabel: 'generatesLabel',
  ignoreMissingValue: 'ignoresMissingValue',
  omitSpacing: 'omitsSpacing',
  valueFromDataSchema: 'resolvesValue',
  rendersOwnLabel: 'hasLabel',
  processSchema: 'setupSchema',
  processValue: 'serializeValue',
  getTypeValidations: 'getValidations'
}

// All types defined so far are dito's own, as `DitoAdmin` imports them:
const builtInTypes = new Set(getTypes())

/**
 * Defines a type of fields, registered under its `type`. Its
 * component receives the props of {@link CustomComponentProps} and emits the
 * events of {@link CustomComponentEmits}, like the components of
 * `type: 'component'`.
 */
export function defineType({
  component,
  override,
  ...descriptor
}: TypeDescriptor): TypeDescriptor {
  for (const key of Object.keys(descriptor)) {
    if (!publicDescriptorKeys.has(key)) {
      const replacement = replacedDescriptorKeys[key]
      throw new Error(
        replacement
          ? `Invalid type descriptor key '${key}', use '${replacement}'.`
          : `Unknown type descriptor key: '${key}'.`
      )
    }
  }
  for (const type of asArray(descriptor.type)) {
    if (builtInTypes.has(type) && !override) {
      throw new Error(
        `Unable to redefine built-in type '${type}' without 'override: true'.`
      )
    }
  }
  return defineTypeDescriptor({
    ...descriptor,
    // Components of `.vue` files and `defineComponent()` are option objects,
    // functional ones carry `props` and `emits` too, all that the contract
    // reads. Vue's `Component` type has no member that says so:
    component: wrapCustomComponent(component as ComponentOptions)
  })
}
