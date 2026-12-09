<template lang="pug">
//- Use a <div> for nested forms, as we shouldn't nest actual <form> tags.
div(
  v-if="nested"
)
  slot
form.dito-scroll-parent(
  v-else
  :aria-label="label ?? undefined"
  @submit.prevent
)
  slot
</template>

<script setup lang="ts">
defineProps<{
  nested?: boolean
  label?: string | null
}>()
</script>
