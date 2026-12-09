<template lang="pug">
i.dito-icon(:class="classes")
</template>

<script setup lang="ts">
import { computed } from 'vue'

const { name, disabled = false } = defineProps<{
  name: string
  disabled?: boolean
}>()

const classes = computed(() => {
  const prefix = 'dito-icon'
  return {
    [`${prefix}--${name}`]: true,
    [`${prefix}--disabled`]: disabled
  }
})
</script>

<style lang="scss">
@import '../styles/_imports';

// `yarn build:icons` converts the icon SVG files to silent classes inside
// `src/styles/mixins/_icons.scss`, making them available to all other sass
// code through `_imports`.
// In order to be able to use them as normal CSS classes, convert them here:
@each $name in $icons {
  .dito-icon--#{$name} {
    &::after {
      @extend %icon--#{$name};

      position: absolute;
    }
  }
}

.dito-icon {
  position: relative;
  width: 1em;
  height: 1em;
  font-style: normal;

  &--disabled {
    color: $color-light;
  }
}
</style>
