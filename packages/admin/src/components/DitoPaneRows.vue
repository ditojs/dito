<!-- eslint-disable vue/no-template-shadow -->
<template lang="pug">
.dito-pane(
  v-resize="onResizePane"
)
  //- Layout sections place the components themselves, with `DitoSchemaField`
  //- and `DitoPane`:
  DitoLayout(
    v-if="layout"
    :render="layout"
  )
  template(
    v-for=`{
      schema,
      dataPath,
      nestedDataPath,
      itemDataPath,
      nested,
      store,
      shouldRender
    }, index in entries`
    v-else
  )
    //- A <span>, for the `.dito-container:first-of-type` selector:
    span.dito-pane__break(
      v-if="['before', 'both'].includes(schema.break)"
    )
    DitoContainer(
      v-if="shouldRender"
      ref="containers"
      :key="nestedDataPath"
      :data-index="index"
      :schema="schema"
      :dataPath="dataPath"
      :data="data"
      :itemDataPath="itemDataPath"
      :store="store"
      :single="single"
      :nested="nested"
      :disabled="disabled"
      :compact="compact"
      :generateLabels="generateLabels"
      :verticalLabels="isInLabeledRow(index)"
      :firstRow="isInFirstRow(index)"
      :lastInRow="isLastInRow(index)"
    )
    span.dito-pane__break(
      v-if="['after', 'both'].includes(schema.break)"
    )
</template>

<script>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

// Renders a layout in a component of its own, so that the layout's reactive
// reads only render it again, not the rows:
const DitoLayout = props => props.render()
DitoLayout.props = { render: { type: Function, required: true } }

// The components of panes in rows that wrap, aligned to the labels in them:
export default {
  components: { DitoLayout },

  props: {
    entries: { type: Array, required: true },
    data: { type: Object, default: null },
    single: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    compact: { type: Boolean, default: false },
    generateLabels: { type: Boolean, default: false },
    // Renders the components of layout sections, see `schemaLayoutKey`:
    layout: { type: Function, default: null }
  },

  setup(props) {
    const containers = useTemplateRef('containers')
    const positions = ref([])

    // Measured positions are objects, or null for containers without height.
    // Removed containers don't necessarily resize the pane:
    const renderedPositions = computed(() =>
      positions.value.some(position => position !== undefined)
        ? positions.value.map((position, index) =>
            props.entries[index]?.shouldRender ? position : null
          )
        : null
    )

    // The indices of the containers in each row, once they are measured:
    const rows = computed(() => {
      const positions = renderedPositions.value
      if (!positions) return null

      const findNextPosition = index => {
        for (let i = index + 1; i < positions.length; i++) {
          if (positions[i]) return positions[i]
        }
        return 0
      }

      // Rows wrap back to the left, also with components aligned vertically:
      const isLastInRow = index => (
        positions[index] && (
          index === positions.length - 1 ||
          findNextPosition(index).left <= positions[index].left
        )
      )

      const rows = []
      let row = []
      for (let index = 0; index < positions.length; index++) {
        row.push(index)
        if (isLastInRow(index)) {
          rows.push(row)
          row = []
        }
      }
      if (row.length > 0) {
        rows.push(row)
      }
      return rows
    })

    const verticalLabelsByIndices = computed(() => {
      if (rows.value) {
        const verticalLabelsByIndices = []
        for (const row of rows.value) {
          // Compact labels display next to their components, so only count the
          // ones of containers higher than one line, or of collapsible ones,
          // which are one line high while collapsed:
          const hasLabelsInRow = row.some(index => {
            const { schema, isLabelled } = props.entries[index]
            const position = renderedPositions.value[index]
            return (
              isLabelled &&
              !!position &&
              (position.height > 2 || !!schema.collapsible)
            )
          })
          for (const index of row) {
            verticalLabelsByIndices[index] = hasLabelsInRow
          }
        }
        return verticalLabelsByIndices
      } else {
        // Guess before measuring, to not render all containers again after.
        // Compact labels display next to their components:
        const hasLabels = (
          !props.compact &&
          props.entries.some(entry => entry.shouldRender && entry.isLabelled)
        )
        return props.entries.map(() => hasLabels)
      }
    })

    watch(
      () => props.entries.length,
      length => {
        positions.value.length = length
      }
    )

    return {
      positions,

      isInLabeledRow(index) {
        return !!verticalLabelsByIndices.value[index]
      },

      // Inlined schemas place their buttons on the line of the first row's
      // labels, at its end:
      isInFirstRow(index) {
        return !!rows.value?.[0].includes(index)
      },

      isLastInRow(index) {
        return !!rows.value?.some(row => row.at(-1) === index)
      },

      onResizePane() {
        nextTick(() => {
          // The containers aren't rendered anymore if the pane was emptied or
          // unmounted in the meantime.
          for (const container of containers.value ?? []) {
            const node = container.$el
            const index = +node.dataset.index
            const bounds = node.getBoundingClientRect()
            const style = getComputedStyle(node)
            const padding = parseFloat(style.padding)
            const fontSize = parseFloat(style.fontSize)
            const height = bounds.height - 2 * padding
            positions.value[index] =
              height <= 0 ? null : { left: bounds.x, height: height / fontSize }
          }
        })
      }
    }
  }
}
</script>

<style lang="scss">
@import '../styles/_imports';

.dito-pane {
  $self: &;
  $root-padding: $content-padding - $form-spacing-half;

  --pane-padding: 0px;
  --container-padding: #{$form-spacing-half};
  --container-padding-top: initial;

  display: flex;
  position: relative;
  flex-flow: row wrap;
  align-items: flex-start;
  align-content: flex-start;
  // Remove the padding added by `.dito-container` inside `.dito-pane`:
  margin: -$form-spacing-half;
  padding: var(--pane-padding);
  // Use `flex: 0%` for all `.dito-pane` except `.dito-pane__main`,
  // so that the `.dito-buttons--main` can be moved all the way to the bottom.
  flex: 0%;

  &__main {
    flex: 100%;
  }

  &--padding-root {
    // A root-level pane inside a scroll view. Clear negative margin from above.
    margin: 0;
    // Move the negative margin used to remove the padding added by
    // `.dito-container` inside `.dito-pane` to the padding:
    --pane-padding: #{$root-padding};

    &#{$self}--single {
      --pane-padding: #{$content-padding};
      --container-padding: 0px;
    }

    // Set the components at the root further apart than the ones inside
    // sections, objects and items, but start the first row where it was:
    &:not(#{$self}--single) {
      --container-padding-top: #{$form-root-spacing};

      padding-top: calc(
        var(--pane-padding) - #{$form-root-spacing - $form-spacing-half}
      );
    }

    &:has(> .dito-container--label-vertical:first-of-type) {
      // Reduce top spacing when the first row has labels.
      margin-top: -$form-spacing-half;
    }

    // Display a ruler between the tabbed components and the main components.
    // `dito-pane__tab` and `dito-pane__main` are set on the panes themselves,
    // see `DitoSchema`:
    &#{$self}__tab + #{$self}__main {
      &::before {
        // Use a pseudo element to display a ruler with proper margins
        display: block;
        content: '';
        width: 100%;
        border-bottom: $border-style;
        // Shift ruler up by $root-padding to exclude removed $form-spacing-half
        margin: (-$root-padding) $form-spacing-half $root-padding;
        padding: $form-spacing-half;
      }
    }
  }

  &--padding-inlined {
    --pane-padding: 0px;
  }

  &--padding-nested {
    --pane-padding: #{$form-spacing};

    &:has(> .dito-container--label-vertical:first-of-type) {
      // Reduce top spacing when the first row has labels.
      padding-top: $form-spacing-half;
    }
  }

  &--layout {
    // Panes in layouts sit next to fields, not inside containers with padding:
    margin: 0;
  }

  // The labels of fields inside sections, objects and list items are lighter
  // than the labels of what holds them:
  &:not(&--padding-root) > .dito-container > .dito-label label {
    font-weight: normal;
  }

  &__break {
    // `&_break` is rendered as <span> so we can use the
    // `.dito-container:first-of-type` selector to match the first container
    // even if it has a break before it.
    display: block;
    flex: 100%;
    height: 0;
  }
}
</style>
