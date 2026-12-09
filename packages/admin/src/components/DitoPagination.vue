<template lang="pug">
Pagination(
  v-model:page="page"
  :pageSize="limit"
  :total="total"
)
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { DitoPagination as Pagination } from '@ditojs/ui/src'
import type { ListQuery } from '../utils/ListQuery.ts'

const { listQuery } = defineProps<{
  listQuery: ListQuery
  limit: number
  total: number
}>()

const page = computed({
  get() {
    return (+listQuery.query.page || 0) + 1
  },

  set(page: number) {
    listQuery.update({ page: page - 1 })
  }
})
</script>
