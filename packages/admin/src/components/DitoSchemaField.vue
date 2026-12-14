<template lang="pug">
DitoContainer(
  v-if="entry.shouldRender"
  :schema="entry.schema"
  :dataPath="entry.dataPath"
  :data="pane.data"
  :itemDataPath="entry.itemDataPath"
  :store="entry.store"
  :nested="entry.nested"
  :disabled="pane.disabled"
  :compact="pane.compact"
  :generateLabels="pane.generateLabels"
)
  //- The content of the field's custom component:
  template(
    v-if="$slots.default"
    #default
  )
    slot
</template>

<script lang="ts">
// vue-tsc only emits the docs of components from a normal `<script>`:
/**
 * Places the field `name` of the `fields` of a layout section, see
 * {@link SectionSchema.component}, as the section's pane would render it. The
 * default slot is passed on to the custom component of `type: 'component'`.
 */
export default {}
</script>

<script setup lang="ts">
import { computed, inject } from 'vue'
import { useComponentPath } from '../composables/useComponentPath.ts'
import { layoutKey } from '../utils/keys.ts'

const { name } = defineProps<{
  /** The key of the field in the section's `fields`. */
  name: string
}>()

const layout = inject(layoutKey, null)
if (!layout) {
  throw new Error(
    `Unable to place '${name}' outside of sections with 'component'.`
  )
}
// Fields in the slots of other fields continue the path of the pane:
useComponentPath(
  () => layout.props.dataPath,
  () => layout.node.value
)
const pane = layout.props
const entry = computed(() => layout.getEntry(name))
</script>
