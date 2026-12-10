<template lang="pug">
component(
  :is="customComponent"
  :id="componentPath"
  ref="element"
  v-bind="isDisplayOnly ? attributes : { ...attributes, ...model }"
  :schema="schema"
  :context="context"
  :errorsElementId="errorsElementId"
)
  template(
    v-if="$slots.default"
    #default
  )
    slot
</template>

<script lang="ts">
// The field's attributes and listeners fall through to the custom component's
// root element, unless it emits these events.

import {
  computed,
  defineComponent,
  type Component,
  type ComponentOptions,
  type SetupContext
} from 'vue'
import { isArray } from '@ditojs/utils'
import { defineType, getOptionsDataSchema } from '../utils/schema/types.ts'
import { fieldProps, useField } from '../composables/useField.ts'
import { resolveSchemaComponent } from '../utils/schema/setup.ts'
import type { Schema } from '../utils/types.ts'

// Bundlers replace it with the mode of the app:
declare const process: { env: { NODE_ENV?: string } }

const DitoComponentType = defineComponent({
  props: fieldProps,

  setup(props) {
    const { context, componentPath, value, attributes, services } =
      useField(props)
    // The contexts of custom types with options hold them, like selects:
    if (getOptionsDataSchema(props.schema)) {
      props.field.addMembers({
        get options() {
          const { schema, data, dataPath } = props
          return (
            services.dataContext!.model.fields.getOptionsResolver({
              schema,
              data,
              name: schema.name,
              dataPath
            }).value ?? []
          )
        }
      })
    }
    const customComponent = computed(() => props.schema.component)
    return {
      context,
      componentPath,
      attributes,
      customComponent,
      // Display-only components get no value, or it falls through as an
      // attribute to their root element:
      isDisplayOnly: computed(() =>
        isDisplayOnly(customComponent.value, props.schema)
      ),
      model: computed(() => ({
        'modelValue': value.value,
        'onUpdate:modelValue': (newValue: unknown) => (value.value = newValue)
      }))
    }
  }
})

defineType({
  type: 'component',
  component: DitoComponentType,
  // Custom components hold any value, but get none unless their schema has a
  // `default`:
  defaultValue: undefined,
  getProperty: () => ({}),

  async setupSchema({ schema }) {
    await resolveSchemaComponent(schema)
    checkContract(schema.component, schema)
  }
})

// Custom types render their component through the same contract:
export function wrapCustomComponent(component: ComponentOptions): Component {
  checkContract(component)
  return {
    ...DitoComponentType,

    // Vue's `Component` type gives the `setup()` of options untyped props:
    setup(props: any, context: SetupContext) {
      return {
        ...DitoComponentType.setup!(props, context),
        customComponent: component,
        isDisplayOnly: false
      }
    }
  }
}

// Undeclared events fall through as native listeners, so a native `change`
// would emit the schema's `change` event a second time:
function checkContract(component: ComponentOptions, schema?: Schema) {
  if (process.env.NODE_ENV !== 'production' && component) {
    const getMissing = (option: 'props' | 'emits', names: string[]) =>
      names.filter(name => !isDeclared(component, option, name))
    const missing = [
      ...getMissing('props', ['schema', 'context']),
      ...(
        schema && isDisplayOnly(component, schema)
          ? []
          : [
              ...getMissing('props', ['modelValue']),
              ...getMissing('emits', ['update:modelValue', 'change'])
            ]
      )
    ]
    if (missing.length > 0) {
      console.warn(
        `Custom component '${
          component.name ?? component.__file ?? 'anonymous'
        }' doesn't ` +
        `declare the props and emits of its contract: ${missing.join(', ')}.`
      )
    }
  }
}

// Fields without a `default` may only display, with components that declare
// neither the value nor its updates. They may still declare `change`, to keep
// the native events of their own inputs to themselves:
function isDisplayOnly(component: ComponentOptions, schema: Schema) {
  return (
    !('default' in schema) &&
    !isDeclared(component, 'props', 'modelValue') &&
    !isDeclared(component, 'emits', 'update:modelValue')
  )
}

// Look through `extends` and `mixins` too, as Vue merges their declarations:
function isDeclared(
  component: ComponentOptions,
  option: 'props' | 'emits',
  name: string
): boolean {
  const declared = component[option]
  return (
    (
      isArray(declared)
        ? declared.includes(name)
        : Object.hasOwn(declared ?? {}, name)
    ) ||
    [component.extends, ...(component.mixins ?? [])].some(
      parent => parent && isDeclared(parent, option, name)
    )
  )
}

export default DitoComponentType
</script>
