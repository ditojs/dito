<template lang="pug">
.dito-section(
  ref="element"
  :class="{ 'dito-section--labelled': isLabelled }"
  role="region"
  :aria-label="labelText || labelize(schema.name) || undefined"
)
  DitoSchemaInlined.dito-section__schema(
    :schema="formSchema"
    :dataPath="dataPath"
    :data="item"
    :store="store"
    :label="hasLayout ? null : label"
    :info="hasLayout ? null : info"
    :padding="isLabelled ? 'nested' : 'inlined'"
    :bordered="isLabelled"
    :disabled="disabled"
    :collapsed="collapsed"
    :collapsible="collapsible"
  )
</template>

<script setup lang="ts">
import { computed, h, provide, unref, useSlots } from 'vue'
import { labelize } from '@ditojs/utils'
import { fieldProps, useField } from '../composables/useField.ts'
import { getItemFormSchema } from '../utils/schema/lookup.ts'
import { schemaLayoutKey } from '../utils/keys.ts'

const props = defineProps(fieldProps)
const slots = useSlots()
const {
  value,
  context,
  label,
  labelText,
  info,
  disabled,
  getSchemaValue
} = useField(props)
// Nested sections hold their item in their value:
const item = computed(() => (props.nested ? value.value : props.data))
const collapsible = computed(() =>
  getSchemaValue('collapsible', { type: Boolean, default: false })
)
// Layouts place the section's components, see `DitoSchemaField`:
const hasLayout = computed(() => !!props.schema.component)
// The section's `component`, or the widgets of `DitoSection`:
provide(
  schemaLayoutKey,
  computed(() =>
    hasLayout.value
      ? () =>
          h(props.schema.component, {
            schema: props.schema,
            context: unref(context)
          })
      : slots.default
        ? () => slots.default!()
        : null
  )
)
// The header with the label displays above the bordered content:
const isLabelled = computed(() => !!props.schema.label && !hasLayout.value)
const collapsed = computed(
  () => (
    getSchemaValue('collapsed', { type: Boolean, default: false }) &&
    collapsible.value
  )
)
const formSchema = computed(() =>
  getItemFormSchema(props.schema, item.value, context)
)
</script>
