<template lang="pug">
//- Without a label, the buttons show in place, e.g. in the header of the type:
Teleport(
  :to="target"
  :disabled="!target"
  defer
)
  .dito-label-buttons(
    v-bind="$attrs"
  )
    slot
</template>

<script setup lang="ts">
import { computed } from 'vue'

// Teleport roots don't receive attributes, e.g. the classes of their owners:
defineOptions({ inheritAttrs: false })

const { labelId } = defineProps<{
  // The id of the label, see `fieldProps`:
  labelId?: string | null
}>()

// Component paths contain slashes:
const target = computed(
  () => (
    labelId &&
    `#${CSS.escape(labelId)} > .dito-label__buttons`
  )
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-label-buttons {
  display: flex;
  align-items: center;

  &:empty {
    display: none;
  }

  .dito-label__buttons > & {
    margin-left: $form-spacing;
  }

  // The clipboard and the edit buttons of objects, see `DitoSchema`:
  > .dito-buttons + .dito-buttons {
    margin-left: var(--button-margin);
  }
}
</style>
