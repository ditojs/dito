<template lang="pug">
//- Without a value, `<progress>` is indeterminate:
progress.dito-progress(
  :value="value === null ? undefined : value - min"
  :max="max - min"
)
</template>

<script setup lang="ts">
const {
  value = null,
  min = 0,
  max = 1
} = defineProps<{
  value?: number | null
  min?: number
  max?: number
}>()
</script>
