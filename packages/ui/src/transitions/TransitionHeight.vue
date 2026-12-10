<template lang="pug">
Transition(
  v-if="enabled"
  name="dito-height"
  @enter="onEnter"
  @after-enter="onAfterEnter"
  @leave="onLeave"
)
  slot
slot(
  v-else
)
</template>

<script setup lang="ts">
const { enabled = true } = defineProps<{
  enabled?: boolean
}>()

// `Transition` hooks receive an `Element`, here always an HTML one:
const setStyle = (element: Element, style: Record<string, any>) =>
  Object.assign((element as HTMLElement).style, style)

// Force repaint to make sure the animation is triggered correctly.
const forceRepaint = (element: Element) => getComputedStyle(element).height

// Measure and animate in the same task, so the hooks can't run out of order.
// Entering elements stay at the height of `dito-height-enter-from` until the
// frame after the next one, as their content may still change its layout once
// its resize observers ran, e.g. the vertical labels of `DitoPaneRows`:
function onEnter(element: Element) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      // A busy browser can end the transition before we measure, so only
      // animate the height while still entering:
      if (element.classList.contains('dito-height-enter-active')) {
        setStyle(element, { height: 'auto' })
        const { height } = getComputedStyle(element)
        setStyle(element, { height: 0 })
        forceRepaint(element)
        setStyle(element, { height })
      }
    })
  )
}

function onAfterEnter(element: Element) {
  setStyle(element, { height: null })
}

function onLeave(element: Element) {
  const { height } = getComputedStyle(element)
  setStyle(element, { height })
  forceRepaint(element)
  setStyle(element, { height: 0 })
}
</script>

<style lang="scss">
@import '../styles/_imports';

$duration: 0.15s;

.dito-height {
  &-enter-active,
  &-leave-active {
    transition: height $duration $ease-out-quart;
    overflow: hidden;
    transform-origin: top left;
  }

  &-enter-active {
    animation: dito-slide-enter $duration $ease-out-quart;
  }

  &-leave-active {
    animation: dito-slide-leave $duration $ease-out-quart;
  }

  &-enter-from,
  &-leave-to {
    height: 0;
  }
}
</style>
