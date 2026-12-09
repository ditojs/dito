<template lang="pug">
//- With buttons or an info, only the chevron and the text toggle:
component.dito-label(
  v-if="hasContent || collapsible"
  :is="collapsible && !togglesContent ? 'button' : 'div'"
  :class="{ 'dito-label--required': required }"
  v-bind="togglesContent ? null : toggleAttributes"
)
  //- The chevron and the text, which the focus ring of toggles encloses:
  component.dito-label__content(
    :is="collapsible && togglesContent ? 'button' : 'div'"
    v-bind="togglesContent ? toggleAttributes : null"
  )
    .dito-chevron(
      v-if="collapsible"
      :class=`{
        'dito-chevron--open': !collapsed,
        'dito-chevron--double': togglesAll
      }`
    )
    .dito-label__inner(
      v-if="hasContent || prefixes.length > 0 || suffixes.length > 0"
    )
      DitoAffixes(
        v-if="prefixes.length > 0"
        :items="prefixes"
        position="prefix"
        :parentContext="context"
      )
      label(
        v-if="hasContent"
        :for="htmlFor ?? undefined"
        v-html="html"
      )
      DitoAffixes(
        v-if="suffixes.length > 0"
        :items="suffixes"
        mode="ellipsis"
        position="suffix"
        :parentContext="context"
      )
      DitoInfo(
        v-if="info && !collapsible"
        :info="info"
        :label="text"
      )
  //- Outside of the toggle, as buttons can't hold buttons:
  DitoInfo(
    v-if="info && collapsible"
    :info="info"
    :label="text"
  )
  //- Type components teleport their buttons here, see `DitoLabelButtons`:
  .dito-label__buttons(
    v-if="hasButtons"
  )
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { asArray } from '@ditojs/utils'
import DitoAffixes from './DitoAffixes.vue'
import DitoInfo from './DitoInfo.vue'
import { getHtml, getText } from '../utils/html.ts'
import type { Context } from '../utils/schema/types.ts'

const {
  label,
  collapsed = false,
  collapsible = false,
  title,
  info,
  hasButtons = false
} = defineProps<{
  // Text or `html`, or `{ text, prefix, suffix }`:
  label?: any
  // For the callbacks of the affixes:
  context: Context
  htmlFor?: string | null
  collapsed?: boolean
  collapsible?: boolean
  // Draw a double chevron, for toggles of all items:
  togglesAll?: boolean
  // The title and accessible name of the toggle, if not the label:
  title?: string | null
  info?: string | Record<string, any> | null
  // Mark the label of a value that is required:
  required?: boolean
  hasButtons?: boolean
}>()

const emit = defineEmits<{
  toggle: [collapsed: boolean]
}>()

const html = computed(() => getHtml(label))
const text = computed(() => getText(label))
const togglesContent = computed(() => hasButtons || !!info)
const hasContent = computed(() => !!html.value)
const prefixes = computed(() => asArray(label?.prefix))
const suffixes = computed(() => asArray(label?.suffix))
const toggleAttributes = computed(() =>
  collapsible
    ? {
        'type': 'button',
        title,
        'aria-label': title,
        'aria-expanded': !collapsed,
        'onClick': () => emit('toggle', !collapsed)
      }
    : null
)
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-label {
  $self: &;

  // For buttons and chevron to align right:
  display: flex;
  position: relative;
  // Vertically center all items in the label, e.g. chevron, edit-buttons.
  align-items: center;
  // Let nested labels with ellipsis shrink below their content width.
  min-width: 0;
  min-height: $input-height;
  margin-right: $form-spacing-half; // When inlined.

  &:not(:has(+ .dito-tabs)) {
    // Take full width but only if there aren't also tabs to be centered.
    flex: 1;
  }

  &__content {
    display: contents;
  }

  &__inner {
    flex: 1 0 0%;
    display: flex;
    align-items: center;
    overflow: hidden;
    gap: $input-padding-hor;
  }

  label {
    @include ellipsis;

    cursor: inherit;
    font-weight: bold;
    line-height: $input-height;
  }

  // Fix alignment of sub and sup elements in label content.
  sub,
  sup {
    display: inline-block;
    vertical-align: baseline;
  }

  sub {
    transform: translateY(4px);
  }

  sup {
    transform: translateY(-4px);
  }

  &--required label::after {
    content: '*';
    margin-left: 0.15em;
  }

  &--fill {
    width: 100%;
    // Size only by the container, so that long text is clipped with an
    // ellipsis instead of widening the layout, e.g. the tables of lists:
    contain: inline-size;
  }

  // The info of collapsible labels follows their toggle, while the gap of the
  // label's content spaces the other ones:
  > .dito-info {
    margin-left: $input-padding-hor;
  }

  &__buttons {
    display: flex;
    margin-left: auto;
  }

  // Keep the round buttons at the end of the label apart from the component,
  // like the buttons in the headers of forms, unless it draws no frame, as
  // collapsed and empty objects don't:
  &:has(> #{$self}__buttons > .dito-label-buttons:not(:empty)):not(
      :has(+ .dito-object--empty)
    ) {
    margin-bottom: $form-spacing-half;
  }

  @at-root button#{&},
    button#{&}__content {
    border: 0;
    padding: 0;
    background: none;
    text-align: start;

    &:hover {
      .dito-chevron {
        color: $color-darker;
      }
    }

    &:focus-visible {
      outline: none;
    }
  }

  // The label or its content toggles, but the focus ring only encloses the
  // content, padded for it:
  @at-root button#{&} > #{&}__content,
    button#{&}__content {
    display: flex;
    align-items: center;
    position: relative;
    min-width: 0;
    padding: 0 $focus-ring-padding;
    margin-left: -$focus-ring-padding;

    > #{$self}__inner {
      flex: 0 1 auto;
    }

    // Suffixes with ellipsis have no width of their own, so the content
    // fills the row for them to clip their text in:
    &:has(> #{$self}__inner > .dito-affixes--ellipsis) {
      flex: 1;

      > #{$self}__inner {
        flex: 1 0 0%;
      }
    }
  }

  @at-root button#{&}:focus-visible > #{&}__content,
    button#{&}__content:focus-visible {
    @include focus-ring-line;
  }
}
</style>
