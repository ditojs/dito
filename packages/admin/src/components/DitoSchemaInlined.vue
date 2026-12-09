<template lang="pug">
DitoSchema.dito-schema-inlined(
  :schema="schema"
  :dataPath="dataPath"
  :data="data"
  :store="store"
  :label="isCompact ? null : label"
  :info="info"
  :padding="padding ?? 'inlined'"
  :inlined="true"
  :bordered="bordered"
  :disabled="disabled"
  :compact="isCompact"
  :collapsed="collapsed"
  :collapsible="collapsible"
  :generateLabels="!isCompact"
  :idle="isIdle"
  :headedByLabel="headedByLabel"
  @toggle="$emit('toggle', $event)"
  @mouseenter="isHovered = true"
  @mouseleave="isHovered = false"
  @focusin="hasFocus = true"
  @focusout="onFocusOut"
)
  //- The edit buttons take the schema of the list or object that holds the
  //- item, while `schema` is the item's form. The schema passes their class,
  //- and whether they are idle in its header:
  template(#edit-buttons="{ class: buttonsClass, idle }")
    DitoEditButtons(
      v-if="deletable || draggable || editable || insertIndex != null"
      :class="buttonsClass"
      :idle="idle"
      :schema="sourceContext?.schema"
      :formSchema="schema"
      :dataPath="dataPath"
      :data="data"
      :store="store"
      :disabled="disabled"
      :deletable="deletable"
      :draggable="draggable"
      :editable="editable"
      :editPath="editPath"
      :creatable="insertIndex != null"
      :createPath="createPath"
      :insertIndex="insertIndex"
      @delete="$emit('delete')"
      @move="$emit('move', $event)"
    )
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useServices } from '../composables/useSchemaContext.ts'
import { isCompact as isCompactSchema } from '../utils/schema/structure.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = defineProps<{
  schema: Schema
  dataPath: string
  data: Data
  store: Record<string, any>
  label?: string | Record<string, any> | null
  info?: string | Record<string, any> | null
  padding?: string | null
  bordered?: boolean
  disabled: boolean
  collapsed?: boolean
  collapsible?: boolean
  draggable?: boolean
  editable?: boolean
  deletable?: boolean
  editPath?: string | null
  createPath?: string | null
  insertIndex?: number | null
  // Whether the label of the object field heads it, see `DitoSchema`:
  headedByLabel?: boolean
}>()

defineEmits<{
  delete: []
  move: [delta: number]
  toggle: [collapsed: boolean]
}>()

const services = useServices()
// Render the buttons other than edit and remove only while the item is
// hovered or holds the focus, or always on devices without hover:
const hasHover = !window.matchMedia('(hover: none)').matches
const isHovered = ref(false)
const hasFocus = ref(false)
const sourceContext = computed(() => services.sourceContext)
const isCompact = computed(() => isCompactSchema(props.schema))
const isIdle = computed(
  () => hasHover && !isHovered.value && !hasFocus.value
)

const onFocusOut = (event: FocusEvent) => {
  hasFocus.value = (event.currentTarget as Element).contains(
    event.relatedTarget as Node | null
  )
}
</script>

<style lang="scss">
.dito-schema-inlined {
  // Use grid layout for two reasons: For `TransitionHeight` to work smoothly,
  // and to align the header above the content.
  display: grid;
  grid-template-rows: min-content;
  grid-template-columns: 100%;
}
</style>
