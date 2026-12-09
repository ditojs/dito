<template lang="pug">
//- The sortable is always rendered, also when not `draggable`, so that the
//- children aren't remounted when `draggable` changes.
UseSortable.dito-draggable(
  ref="sortable"
  :class=`{
    'dito-draggable--chosen': isChosen,
    'dito-draggable--dragging': isDragging
  }`
  :as="as"
  :modelValue="modelValue"
  :options="sortableOptions"
  @update:modelValue="onUpdateModelValue"
)
  slot
</template>

<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import { UseSortable } from '@vueuse/integrations/useSortable/component'
import Sortable, { type Options, type SortableEvent } from 'sortablejs'
import { useDomEvents } from '../composables/useDomEvents.ts'

const {
  as = 'div',
  options,
  draggable = true
} = defineProps<{
  modelValue: any[]
  as?: string
  options: Options
  draggable?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: any[]] }>()

// `UseSortable` declares no events, so its list is typed here:
function onUpdateModelValue(value: unknown) {
  emit('update:modelValue', value as any[])
}

const { domOn } = useDomEvents()
// An item is pressed, before it's dragged:
const isChosen = ref(false)
const isDragging = ref(false)
// The document handlers that clear `isDragging` after dragging:
let dragEndHandlers: { remove(): void } | null = null

const removeDragEndHandlers = () => {
  dragEndHandlers?.remove()
  dragEndHandlers = null
}

const onMouseAfterDragEnd = () => {
  isDragging.value = false
  removeDragEndHandlers()
}

// `UseSortable` reads its options only once when it's mounted: Delegate to
// the current `options`, and toggle `disabled` in the watcher below.
const sortableOptions: Options = {
  ...options,
  disabled: !draggable,

  onChoose(event: SortableEvent) {
    options.onChoose?.(event)
    isChosen.value = true
  },

  onUnchoose(event: SortableEvent) {
    options.onUnchoose?.(event)
    isChosen.value = false
  },

  onStart(event: SortableEvent) {
    options.onStart?.(event)
    isDragging.value = true
    removeDragEndHandlers()
  },

  onEnd(event: SortableEvent) {
    options.onEnd?.(event)
    // Keep `isDragging` true until the next mouse interaction so that
    // confused hover states are cleared before removing the hover catcher.
    removeDragEndHandlers()
    dragEndHandlers = domOn(document, {
      mousedown: onMouseAfterDragEnd,
      mousemove: onMouseAfterDragEnd,
      mouseleave: onMouseAfterDragEnd
    })
  }
}

// Toggle the `Sortable` instance that `UseSortable` created on its element:
const sortable = useTemplateRef<InstanceType<typeof UseSortable>>('sortable')
watch(
  () => draggable,
  draggable => {
    const element = sortable.value?.$el
    if (element instanceof HTMLElement) {
      Sortable.get(element)?.option('disabled', !draggable)
    }
  }
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-draggable {
  // Overlay a hover catcher while we're dragging to prevent hover states from
  // getting stuck / confused. Safari struggles with this, so disable it there.
  // Modifiers instead of `:has(&__chosen)`, see `dito-affix--hover`.
  @include browser-query(('chrome', 'firefox')) {
    &--chosen,
    &--dragging {
      > * {
        position: relative;

        > :first-child::after {
          content: '';
          position: absolute;
          inset: 0;
        }
      }
    }
  }

  &__fallback {
    filter: drop-shadow(0 2px 4px $color-shadow);

    // Nested <td> need to also switch to `display: flex` style during dragging.
    &,
    td {
      display: flex;

      > * {
        flex: 1;
      }
    }
  }
}
</style>
