<template lang="pug">
.dito-qr-code
  img.dito-qr-code__image(
    :src="src"
    alt="QR code"
  )
</template>

<script setup lang="ts">
// The QR code of its value, e.g. of the TOTP setup in the security dialog, as
// a `{ type: 'component' }` schema.

import { computed } from 'vue'
import { generate } from 'lean-qr'
import { toSvgDataURL } from 'lean-qr/extras/svg'
import type { Context } from '../utils/schema/types.ts'
import type { Schema } from '../utils/types.ts'

const { modelValue } = defineProps<{
  schema: Schema
  context: Context
  modelValue: string
}>()

defineEmits<{
  'update:modelValue': [value: string]
  'change': [value: string]
}>()

const src = computed(() => toSvgDataURL(generate(modelValue)))
</script>

<style lang="scss">
.dito-qr-code__image {
  display: block;
  width: 160px;
  margin: 0 auto;
}
</style>
