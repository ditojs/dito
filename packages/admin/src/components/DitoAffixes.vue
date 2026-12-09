<template lang="pug">
.dito-affixes(
  v-if="hasContent()"
  :class="classes"
)
  slot(name="prepend")
  DitoAffix.dito-affix(
    v-for="(item, index) in visibleItems"
    :key="index"
    :class="getItemClasses(item)"
    :style="item.style"
    :item="item"
    :context="parentContext"
  )
  slot(name="append")
  DitoInfo(
    v-if="inlineInfo"
    :info="inlineInfo"
  )
</template>

<script setup lang="ts">
import { computed, useSlots } from 'vue'
import { asArray, isString, isHtml } from '@ditojs/utils'
import { hasSlotContent } from '@ditojs/ui/src'
import DitoAffix from './DitoAffix.vue'
import DitoInfo from './DitoInfo.vue'
import { shouldRenderSchema } from '../utils/schema/value.ts'
import type { Context } from '../utils/schema/types.ts'

type Item = Record<string, any>

const {
  items,
  mode,
  position,
  absolute,
  clearable,
  hasValue,
  disabled,
  inlineInfo,
  parentContext
} = defineProps<{
  items?: string | Item | (string | Item)[] | null
  mode?: string | null
  position?: string | null
  absolute?: boolean
  // The clear button only shows when both are true:
  clearable?: boolean
  hasValue?: boolean
  disabled?: boolean
  inlineInfo?: string | Item | null
  // For the callbacks of the items:
  parentContext: Context
}>()

const emit = defineEmits<{
  clear: []
}>()

const slots = useSlots()

const visibleItems = computed<Item[]>(() => [
  ...(asArray(items).filter(Boolean) as (string | Item)[])
    .map(item =>
      isString(item) || isHtml(item)
        ? { type: 'text', text: item }
        : item.type
          ? item
          : item.text != null
            ? { type: 'text', ...item }
            : item
    )
    .filter(item => shouldRenderSchema(item, parentContext)),
  ...(
    clearable && hasValue
      ? [
          {
            type: 'button',
            icon: 'clear',
            title: 'Clear',
            hover: true,
            disabled,
            onClick: () => emit('clear')
          }
        ]
      : []
  )
])

const classes = computed(() => {
  const prefix = 'dito-affixes'
  return {
    [`${prefix}--${position}`]: position,
    [`${prefix}--${mode}`]: mode,
    [`${prefix}--absolute`]: absolute,
    [`${prefix}--hover`]: visibleItems.value.some(item => item.hover)
  }
})

// Called in the template, as the slots aren't reactive:
function hasContent() {
  return (
    visibleItems.value.length > 0 ||
    !!inlineInfo ||
    hasSlotContent(slots.prepend) ||
    hasSlotContent(slots.append)
  )
}

function getItemClasses(item: Item) {
  const prefix = 'dito-affix'
  return [
    {
      [`${prefix}--${item.type}`]: item.type,
      [`${prefix}--hover`]: item.hover,
      [`${prefix}--ellipsis`]: (
        mode === 'ellipsis' &&
        item.type === 'text'
      )
    },
    item.class
  ]
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-affixes {
  $self: &;

  @include user-select(none);

  display: flex;
  position: relative;
  align-items: center;
  gap: $input-padding-hor;

  &--absolute {
    position: absolute;
    inset: $border-width;
    margin: $input-padding-ver $input-padding-hor;
    pointer-events: none;

    > * {
      pointer-events: auto;
    }

    &#{$self}--prefix {
      right: unset;
    }

    &#{$self}--suffix {
      left: unset;
    }
  }

  &--ellipsis {
    flex: 1;
  }

  &--input {
    color: $color-grey;

    // While the input that holds the affixes has the focus. Not with `:has()`
    // on the input, see `dito-affix--hover`:
    @at-root :focus-within > & {
      color: $color-active;
    }
  }

  // Hide the other affixes of the side while its hover affix shows. A
  // modifier instead of `:has(> .dito-affix--hover)`, see `dito-affix--hover`:
  &--hover {
    @at-root :hover > & > :not(.dito-affix--hover) {
      visibility: hidden;
    }
  }
}
</style>
