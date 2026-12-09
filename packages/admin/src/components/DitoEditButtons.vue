<template lang="pug">
//- Set `@click.stop` to prevent click events from bubbling to dito-label.
DitoButtons.dito-edit-buttons(
  :class="{ 'dito-buttons--round': round }"
  :buttons="buttons"
  :dataPath="dataPath"
  :data="data"
  :itemDataPath="context.itemDataPath"
  :store="store"
  :nested="nested"
  :disabled="disabled"
  @click.stop
)
  //- Idle buttons keep only their space, with placeholders:
  DitoDragHandle(
    v-if="draggable && !idle"
    :disabled="isDraggableDisabled"
    @move="delta => $emit('move', delta)"
  )
  span.dito-button.dito-button--placeholder(
    v-else-if="draggable"
    :class="`dito-button--${verbs.drag}`"
  )
  DitoButton(
    v-if="editable"
    as="RouterLink"
    :to="editRoute"
    :verb="verbs.edit"
    :disabled="isEditableDisabled"
  )
  DitoCreateButton(
    v-if="creatable && !idle"
    :schema="schema"
    :dataPath="dataPath"
    :data="data"
    :itemDataPath="context.itemDataPath"
    :store="store"
    :nested="nested"
    :path="createPath"
    :verb="verbs.create"
    :text="insertIndex != null ? null : createButtonText"
    :disabled="isCreatableDisabled"
    :insertIndex="insertIndex"
  )
  span.dito-button.dito-button--placeholder(
    v-else-if="creatable"
    :class="`dito-button--${verbs.create}`"
  )
  DitoButton(
    v-if="deletable"
    :verb="verbs.delete"
    :disabled="isDeletableDisabled"
    @click="$emit('delete')"
  )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { DitoButton } from '@ditojs/ui/src'
import { capitalize } from '@ditojs/utils'
import DitoDragHandle from './DitoDragHandle.vue'
import { useSchemaContext } from '../composables/useSchemaContext.ts'
import { useSchemaValue } from '../composables/useSchemaValue.ts'
import { getVerbs } from '../utils/services.ts'
import { isInlined } from '../utils/schema/structure.ts'
import type { Data, Schema } from '../utils/types.ts'

const props = withDefaults(
  defineProps<{
    buttons?: Record<string, Schema> | null
    // The owning source or select, which the flag props are resolved from:
    schema: Schema
    // The form of the item, which can disable the buttons of its items:
    formSchema?: Schema | null
    dataPath: string
    data?: Data | null
    // The data path of `data`, if it isn't the item at `dataPath`, e.g. of the
    // list data of list buttons in single component views:
    itemDataPath?: string | null
    store: Record<string, any>
    nested?: boolean
    disabled: boolean
    draggable?: boolean
    editable?: boolean
    creatable?: boolean
    deletable?: boolean
    editPath?: string | null
    editQuery?: Record<string, any> | null
    createPath?: string | null
    insertIndex?: number | null
    // Render the drag and create buttons as placeholders, in idle items:
    idle?: boolean
    // Round in lists and objects, square and compact in the rows of trees:
    round?: boolean
  }>(),
  {
    buttons: null,
    formSchema: null,
    data: null,
    itemDataPath: null,
    editPath: null,
    editQuery: null,
    createPath: null,
    insertIndex: null,
    round: true
  }
)

defineEmits<{
  delete: []
  move: [delta: number]
}>()

const { context, services } = useSchemaContext(props)
const { getSchemaValue, getLabelText } = useSchemaValue(context)
const verbs = computed(() => getVerbs(services))

// Forms can disable each option with `false` or a callback returning it:
const hasFormOption = (name: string) => (
  !props.formSchema ||
  getSchemaValue(name, {
    schema: props.formSchema,
    type: Boolean,
    default: true
  })
)

const editRoute = computed(() => {
  const { editPath, editQuery } = props
  return editPath
    ? { path: editPath, query: editQuery ?? undefined }
    : {}
})

const isDraggableDisabled = computed(
  () => props.disabled || !hasFormOption('draggable')
)

const isDeletableDisabled = computed(
  () => props.disabled || !hasFormOption('deletable')
)

const isEditableDisabled = computed(
  () => props.disabled || !props.editPath || !hasFormOption('editable')
)

const isCreatableDisabled = computed(
  () => (
    props.disabled ||
    // Inlined sources create their items in place, without a route:
    !props.createPath && !isInlined(props.schema) ||
    !hasFormOption('creatable')
  )
)

const createButtonText = computed(() => {
  const formLabel = getLabelText(props.schema.form)
  return (
    // Allow schema to override create button through creatable object:
    getSchemaValue('creatable')?.label ||
    // Derive the label from the form label for sources with one form:
    (formLabel && `${capitalize(verbs.value.create)} ${formLabel}`) ||
    null
  )
})
</script>

<style lang="scss">
.dito-edit-buttons {
  // Override cursor from collapsible dito-label:
  cursor: default;
  flex: none;
}
</style>
