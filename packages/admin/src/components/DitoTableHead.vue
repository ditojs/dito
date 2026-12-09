<template lang="pug">
thead.dito-table-head
  tr
    template(
      v-for="column in columns"
    )
      th(
        v-if="shouldRenderSchema(column)"
        scope="col"
        :class="getColumnClass(column)"
        :aria-sort="column.sortable ? getSortState(column) : undefined"
      )
        DitoButton(
          v-if="column.sortable"
          :class="getSortClass(column)"
          @click="sortByColumn(column)"
        )
          .dito-button__order-arrows
          span {{ getLabelText(column) }}
        span(
          v-else
        ) {{ getLabelText(column) }}
    th(
      v-if="hasEditButtons"
    )
      //- Empty <span> is needed for styling, see _table.scss
      span
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { DitoButton } from '@ditojs/ui/src'
import { hyphenate } from '@ditojs/utils'
import { useSchemaValue } from '../composables/useSchemaValue.ts'
import type { ListQuery } from '../utils/ListQuery.ts'
import type { Context } from '../utils/schema/types.ts'
import type { Schema } from '../utils/types.ts'

const { listQuery, context } = defineProps<{
  listQuery: ListQuery
  columns: Record<string, Schema>
  hasEditButtons: boolean
  // For the callbacks of the columns, like for the cells:
  context: Context
}>()

const sort = computed(() => {
  const [name, order] = (listQuery.query.order || '').split(/\s+/)
  return { name, order }
})

const { getLabelText, shouldRenderSchema } = useSchemaValue(context)

function getColumnClass(column: Schema) {
  return `dito-column--${hyphenate(column.name)}`
}

function getSortClass(column: Schema) {
  const { name, order } = sort.value
  return name === column.name
    ? `dito-button--selected dito-button--order-${order}`
    : null
}

function getSortState(column: Schema) {
  const { name, order } = sort.value
  const states: Record<string, 'ascending' | 'descending'> = {
    asc: 'ascending',
    desc: 'descending'
  }
  return states[name === column.name && order] || 'none'
}

function sortByColumn(column: Schema) {
  const { name, order } = sort.value
  // Toggle order if the same column is clicked again.
  const newOrder = name === column.name && order === 'asc' ? 'desc' : 'asc'
  // Sorting resets the page, as the sorted list has other pages.
  listQuery.update(
    { order: `${column.name} ${newOrder}` },
    { resetPage: true }
  )
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-table-head {
  @include user-select(none);

  tr {
    th {
      padding: 0;
      font-weight: normal;
      text-align: left;
      white-space: nowrap;

      .dito-button {
        // Convention: Nested spans handle padding, see below
        display: block; // Override default inline-flex positioning.
        padding: 0;
        width: 100%;
        text-align: inherit;
        border-radius: 0;
      }

      span {
        display: inline-block;
        // Convention: Nested spans handle padding
        padding: $input-padding;

        &:empty::after {
          // Prevent empty <th> from collapsing
          content: '\200b'; // zero-width space;
        }
      }

      > span {
        display: block;
      }
    }
  }
}
</style>
