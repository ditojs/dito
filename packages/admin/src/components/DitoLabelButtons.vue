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

<script>
import { computed } from 'vue'

export default {
  // Teleport roots don't receive attributes, e.g. the classes of their owners:
  inheritAttrs: false,

  props: {
    // The id of the label, see `fieldProps`:
    labelId: { type: String, default: null }
  },

  setup(props) {
    return {
      // Component paths contain slashes:
      target: computed(
        () => (
          props.labelId &&
          `#${CSS.escape(props.labelId)} > .dito-label__buttons`
        )
      )
    }
  }
}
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
