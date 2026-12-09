<template lang="pug">
PaginationRoot.dito-pagination(
  v-model:page="currentPage"
  aria-label="Pagination"
  :total="total"
  :itemsPerPage="pageSize"
  :siblingCount="1"
  showEdges
)
  .dito-pagination__total(
    v-if="showTotal"
  )
    template(
      v-if="total > 0"
    ) {{ first }} – {{ last }} / {{ total }}
  PaginationList.dito-buttons.dito-buttons--round(
    v-if="numPages > 1"
    v-slot="{ items }"
  )
    PaginationPrev.dito-button.dito-pagination__prev(
      aria-label="Previous page"
    )
      DitoIcon(name="arrow")
    template(
      v-for="(item, index) in items"
      :key="index"
    )
      PaginationListItem.dito-button(
        v-if="item.type === 'page'"
        :value="item.value"
      )
      //- The ellipses jump ten pages, back before the current page and forward
      //- after it:
      button.dito-pagination__ellipsis(
        v-else
        type="button"
        :class=`{
          'dito-pagination__ellipsis--back':
            getJumpPage(items, index) < currentPage
        }`
        :aria-label="`Page ${getJumpPage(items, index)}`"
        @click="currentPage = getJumpPage(items, index)"
      )
    PaginationNext.dito-button.dito-pagination__next(aria-label="Next page")
      DitoIcon(name="arrow")
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  PaginationList,
  PaginationListItem,
  PaginationNext,
  PaginationPrev,
  PaginationRoot
} from 'reka-ui'
import DitoIcon from './DitoIcon.vue'

const {
  total = 0,
  page = 1,
  pageSize = 10,
  showTotal = true
} = defineProps<{
  total?: number
  page?: number
  pageSize?: number
  showTotal?: boolean
}>()

const emit = defineEmits<{
  'update:page': [page: number]
}>()

const currentPage = ref(page)

const first = computed(() => (currentPage.value - 1) * pageSize + 1)
const last = computed(() => Math.min(first.value + pageSize - 1, total))
const numPages = computed(() => Math.ceil(total / pageSize))

watch(
  () => page,
  value => {
    currentPage.value = value
  }
)

watch(
  () => pageSize,
  () => {
    // Without items there are no pages, but page 1 remains valid.
    const lastPage = Math.max(1, numPages.value)
    if (currentPage.value > lastPage) {
      currentPage.value = lastPage
    }
  }
)

watch(currentPage, page => emit('update:page', page))

function getJumpPage(items: { type: string; value?: number }[], index: number) {
  const currentIndex = items.findIndex(
    ({ value }) => value === currentPage.value
  )
  return index < currentIndex
    ? Math.max(1, currentPage.value - 10)
    : Math.min(numPages.value, currentPage.value + 10)
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-pagination {
  display: flex;

  &__total {
    @include ellipsis;

    margin: 0 0.5em;
    line-height: $input-height;
  }

  .dito-button {
    transition:
      all 0.3s ease,
      color 0s,
      background 0s,
      border 0s;
    font-variant-numeric: tabular-nums;
    padding: 0 0.5em;

    &[data-selected] {
      @include button-active;
    }

    // As wide as the page buttons, which the padding beside the icon exceeds:
    &.dito-pagination__prev,
    &.dito-pagination__next {
      padding: 0;
    }
  }

  &__prev .dito-icon {
    transform: scaleX(-1);
  }

  &__ellipsis {
    @extend %button--plain;

    position: relative;
    min-width: $input-height;
    min-height: $input-height;

    &::before {
      @extend %icon--ellipsis;
    }

    // Show where the jump goes:
    &:hover::before {
      @extend %icon--chevrons;
    }

    &--back::before {
      transform: scaleX(-1);
    }

    &:focus-visible {
      color: $color-active;
    }
  }
}
</style>
