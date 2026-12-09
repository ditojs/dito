<template lang="pug">
//- Inlined items render their form, others the source's `component`, or the
//- label that the source renders for them.
DitoSchemaInlined(
  v-if="isInlinedSource"
  :label="label"
  :schema="formSchema"
  :dataPath="dataPath"
  :data="data"
  :store="store"
  :disabled="disabled"
  :collapsed="collapsed"
  :collapsible="collapsible"
  :deletable="deletable"
  :draggable="draggable"
  :editable="editable"
  :editPath="editPath"
  :createPath="createPath"
  :insertIndex="insertIndex"
  :headedByLabel="headedByLabel"
  @delete="$emit('delete')"
  @move="$emit('move', $event)"
)
component(
  v-else-if="schema.component"
  :is="schema.component"
  :schema="schema"
  :context="context"
  :modelValue="data"
)
span(
  v-else
  v-html="labelHtml"
)
</template>

<script setup lang="ts">
import { computed, h, provide, useSlots } from 'vue'
import { useSchemaContext } from '../composables/useSchemaContext.ts'
import { isInlined } from '../utils/schema/structure.ts'
import { schemaLayoutKey, sourceSchemaKey } from '../utils/keys.ts'
import { getHtml } from '../utils/html.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = withDefaults(
  defineProps<{
    // The list or object source that holds the item:
    schema: Schema
    // The form of the item, which inlined items render:
    formSchema: Schema
    dataPath: string
    data: Data
    // `null` in object sources:
    index?: number | null
    store: Record<string, any>
    disabled: boolean
    // The remaining props only apply to inlined items:
    collapsed?: boolean
    collapsible?: boolean
    draggable?: boolean
    editable?: boolean
    deletable?: boolean
    editPath?: string | null
    createPath?: string | null
    insertIndex?: number | null
    // Whether the label of object fields heads their form, see `DitoSchema`:
    headedByLabel?: boolean
  }>(),
  {
    index: null,
    editPath: null,
    createPath: null,
    insertIndex: null
  }
)

defineEmits<{
  delete: []
  move: [delta: number]
}>()

const slots = useSlots()

// The form of the item displays an item of the source:
provide(
  sourceSchemaKey,
  computed(() => props.schema)
)
const { createContext, services } = useSchemaContext(props)
const label = computed(() =>
  services.sourceContext!.getSourceItemLabel(props.data, props.index)
)
// For the custom components that render the items, and the slots of
// `DitoListField` and `DitoObjectField`:
const context = createContext()
// For the components that lay out the forms of inlined items:
const formContext = createContext({
  get schema() {
    return props.formSchema
  }
})
// The layout of inlined items: the component of their form, or the widgets
// of `DitoListField` and `DitoObjectField`, with the context of the item:
provide(
  schemaLayoutKey,
  computed(() =>
    props.formSchema.component
      ? () =>
          h(props.formSchema.component, {
            schema: props.formSchema,
            context: formContext
          })
      : slots.default
        ? () => slots.default!({ context })
        : null
  )
)
const isInlinedSource = computed(() => isInlined(props.schema))
const labelHtml = computed(() => getHtml(label.value))
</script>
