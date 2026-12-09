<template lang="pug">
DropdownMenuRoot(
  :modal="false"
  @update:open="onUpdateOpen"
)
  DropdownMenuTrigger(
    asChild
    :disabled="disabled"
  )
    DitoButton.dito-menu-button(
      ref="button"
      :class="{ 'dito-menu-button--attached': attached }"
      v-bind="$attrs"
    )
      slot
  //- No portal, so that the styles apply:
  DropdownMenuContent.dito-menu-button__menu(
    ref="menu"
    v-bind="placement"
    :class="{ 'dito-menu-button__menu--attached': attached }"
    :side="side"
    :align="alignment"
    :sideOffset="sideOffset"
    loop
  )
    DropdownMenuItem.dito-menu-button__item(
      v-for="item in items"
      :key="item.value"
      :disabled="item.disabled"
      :title="item.icon ? item.label : null"
      :class="{ 'dito-menu-button__item--icon': item.icon }"
      @select="$emit('select', item)"
    )
      DitoIcon(
        v-if="item.icon"
        :name="item.icon"
      )
      template(
        v-else
      ) {{ item.label }}
</template>

<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import DitoButton from './DitoButton.vue'
import DitoIcon from './DitoIcon.vue'
import { usePopupPlacement } from '../utils/vue.ts'

interface MenuItem {
  value: any
  label?: string | null
  icon?: string
  disabled?: boolean
}

// A button that opens a menu of `items`, built on reka-ui's `DropdownMenu`,
// and emits `select` with the chosen item. Attributes go to the button.
defineOptions({ inheritAttrs: false })

const {
  items,
  side = 'bottom',
  align = 'center',
  attached = false,
  cover = false,
  disabled = false
} = defineProps<{
  items: MenuItem[]
  // Where the menu opens, as in reka-ui's `DropdownMenuContent`:
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  // Join the menu and the button into one shape, as wide as the wider of
  // the two:
  attached?: boolean
  // Open the menu over the button instead of next to it:
  cover?: boolean
  disabled?: boolean
}>()

defineEmits<{
  select: [item: MenuItem]
}>()

const button = useTemplateRef<InstanceType<typeof DitoButton>>('button')
const menu = useTemplateRef<InstanceType<typeof DropdownMenuContent>>('menu')
const placement = usePopupPlacement(() => button.value!.$el)
const alignment = ref(align)
const sideOffset = ref(4)

async function onUpdateOpen(open: boolean) {
  const { offsetHeight, offsetWidth } = button.value!.$el
  sideOffset.value = cover
    ? -(/top|bottom/.test(side) ? offsetHeight : offsetWidth)
    : attached
      ? 0
      : 4
  alignment.value = align
  if (open && align === 'center' && /top|bottom/.test(side)) {
    // reka-ui's flip never leaves `center`, so a centered menu that
    // doesn't fit aligns with the button's edge on that side. reka-ui
    // positions the menu in microtasks, so this runs before it shows:
    await nextTick()
    const { offsetWidth: width } = menu.value!.$el
    const bounds = button.value!.$el.getBoundingClientRect()
    const { left, right } =
      placement.collisionBoundary?.getBoundingClientRect() ?? {
        left: 0,
        right: document.documentElement.clientWidth
      }
    const center = (bounds.left + bounds.right) / 2
    alignment.value =
      center + width / 2 > right
        ? 'end'
        : center - width / 2 < left
          ? 'start'
          : 'center'
  }
}
</script>

<style lang="scss">
@use 'sass:list';
@import '../styles/_imports';

$menu-button-radius: 0.5em;
$menu-button-padding: 0.25em;

.dito-menu-button__menu {
  @extend %popup;

  padding: $menu-button-padding;
  border-radius: $menu-button-radius;
  background: $button-color;
  box-shadow: $shadow-window;
  // Fit long menus into the room that reka-ui measures, and scroll them
  // only vertically, also when a scrollbar narrows the items:
  box-sizing: border-box;
  max-width: var(--reka-dropdown-menu-content-available-width);
  max-height: var(--reka-dropdown-menu-content-available-height);
  overflow: hidden auto;
}

// Attached menus continue their open button, without a shadow over it, also
// in groups of round buttons:
.dito-button.dito-menu-button--attached[data-state='open'] {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.dito-menu-button__menu--attached {
  $blur: list.nth($shadow-window, 3);
  // The radius of the buttons that attached menus join:
  $radius: 2 * $border-radius;

  min-width: var(--reka-dropdown-menu-trigger-width);
  padding: 0;
  border-radius: 0 0 $radius $radius;
  clip-path: inset(0 (-$blur) (-2 * $blur));

  .dito-menu-button__item {
    justify-content: center;
    border-radius: 0;
  }
}

.dito-menu-button__item {
  @extend %button--plain;

  display: block;
  padding: 0.6em 1em;
  // Concentric with the menu's corners, around its padding:
  border-radius: $menu-button-radius - $menu-button-padding;
  line-height: 1;
  text-align: left;
  white-space: nowrap;
  @include user-select(none);

  &--icon {
    // Show only the icon, in a square:
    display: flex;
    padding: 0.5em;
  }

  &[data-disabled] {
    color: $color-disabled;
    cursor: default;
  }

  &[data-highlighted] {
    background: $color-active;
    color: $color-white;
    outline: none;
  }
}
</style>
