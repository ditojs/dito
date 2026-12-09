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

<script setup lang="ts">
import { computed, inject } from 'vue'
import { useComponentPath } from '../composables/useComponentPath.ts'
import { layoutKey } from '../utils/keys.ts'

// Places a component of a layout section, as its pane would render it:
const { name } = defineProps<{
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
