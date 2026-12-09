<!-- eslint-disable vue/valid-template-root -->
<template lang="pug">
//- Panels are displayed in the sidebar, see `DitoContainer.panelEntries`.
</template>

<script setup lang="ts">
import { fieldProps, useField } from '../composables/useField.ts'

const props = defineProps(fieldProps)
useField(props)
</script>
