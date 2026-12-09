<template lang="pug">
.dito-scopes
  DitoButton(
    v-for="(scope, key) in scopes"
    :key="key"
    :class="{ 'dito-button--selected': scope.name === listQuery.query.scope }"
    :aria-pressed="scope.name === listQuery.query.scope"
    :title="scope.hint || getLabelText(scope)"
    @click="selectScope(scope)"
  ) {{ getLabelText(scope) }}
</template>

<script setup lang="ts">
import { DitoButton } from '@ditojs/ui/src'
import { useSchemaValue } from '../composables/useSchemaValue.ts'
import type { ListQuery } from '../utils/ListQuery.ts'
import type { Context } from '../utils/schema/types.ts'
import type { Schema } from '../utils/types.ts'

const { listQuery, context } = defineProps<{
  listQuery: ListQuery
  scopes: Record<string, Schema>
  // The context of the list, for the callbacks of the scopes:
  context: Context
}>()

const { getLabelText } = useSchemaValue(context)

function selectScope(scope: Schema) {
  // The order of the scope replaces the order of columns:
  listQuery.update(
    { scope: scope.name, ...('order' in scope && { order: undefined }) },
    { resetPage: true }
  )
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-scopes {
  white-space: nowrap;
  display: flex;
  // Scroll the scopes that don't fit, with room for the focus ring:
  overflow-x: auto;
  padding: $border-width;
  margin: -$border-width;

  .dito-button {
    border-radius: 0;
    flex: 0 0 auto;

    &:first-child {
      border-top-left-radius: 1em;
      border-bottom-left-radius: 1em;
      padding-left: 1em;
    }

    &:last-child {
      border-top-right-radius: 1em;
      border-bottom-right-radius: 1em;
      padding-right: 1em;
    }

    & + .dito-button {
      margin-left: -1px;
    }

    // Don't cover the focused border of buttons:
    &:focus {
      z-index: 1;
    }
  }
}
</style>
