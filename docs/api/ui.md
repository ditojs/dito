# @ditojs/ui

```js
import { DitoButton, DitoDatePicker } from '@ditojs/ui'
import '@ditojs/ui/style.css'
```

Vue 3 components and helpers that the admin is built with, for use in custom
admin components and in other Vue apps. `vue`, `reka-ui` and
`@internationalized/date` are peer dependencies.

Apart from those that the [Admin API](./admin/index.md) lists, the components
of `@ditojs/admin` itself are internal; these are the public ones.

## Entry points

| Entry point               | Description                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ditojs/ui`              | The components and helpers, built as an ES module with its types. Vue and `@ditojs/utils` stay external.                                                                        |
| `@ditojs/ui/style.css`    | The built styles of all components.                                                                                                                                             |
| `@ditojs/ui/imports.scss` | The SCSS variables, functions, mixins and placeholders, for styling your own components to match. See [Styles](#styles).                                                        |
| `@ditojs/ui/src`          | The TypeScript source, `src/index.ts`, for builds that compile Vue single-file components with Pug templates and SCSS themselves, as the admin does. Imports the styles itself. |

The types need `"moduleResolution": "bundler"` and `"skipLibCheck": true` in
the app's `tsconfig.json`.

Inside custom admin components, the admin's styles already include those of
`@ditojs/ui`, so `style.css` isn't needed there.

## Contents

| Section                   | Exports                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Components](#components) | `DitoButton`, `DitoMenuButton`, `DitoIcon`, `DitoInput`, `DitoSwitch`, `DitoPagination`, `DitoProgress`, `DitoDatePicker`, `DitoTimeInput`, `DitoTimePanel`, `TransitionHeight` |
| [Helpers](#helpers)       | `getVerbButtonAttributes()`, `getScrollContainer()`, `hasErrors()`, `addEvents()`, `hasVNodeContent()`, `hasSlotContent()`, `raw()`, `usePopupPlacement()`                      |
| [Styles](#styles)         | CSS classes, SCSS variables, mixins, functions and icons                                                                                                                        |

## Example

A custom admin component that lets editors pick a publication date and mark a
book as featured:

```vue
<template>
  <div class="bookshop-publishing">
    <DitoDatePicker
      v-model="publishedAt"
      placeholder="Publication date"
    />
    <DitoSwitch
      v-model="featured"
      :labels="{ checked: 'featured', unchecked: 'regular' }"
    />
    <DitoButton
      verb="clear"
      text="Reset"
      @click="reset"
    />
  </div>
</template>

<script>
import { DitoButton, DitoDatePicker, DitoSwitch } from '@ditojs/ui'

export default {
  components: { DitoButton, DitoDatePicker, DitoSwitch },

  data() {
    return {
      publishedAt: null,
      featured: false
    }
  },

  methods: {
    reset() {
      this.publishedAt = null
      this.featured = false
    }
  }
}
</script>
```

## Components

```js
import { DitoButton, DitoMenuButton } from '@ditojs/ui'
```

All components are Vue 3 components. Values are bound
with `v-model` (`modelValue`) or `v-model:page`. Components that wrap a native
element pass the attributes they don't declare, including listeners, on to it,
as noted per component.

### DitoButton

Renders a button, by default a `<button type="button">`, so that it doesn't
submit forms by accident.

| Prop       | Type                  | Default    | Description                                                                                                                                                                                                                |
| ---------- | --------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `as`       | `string \| Component` | `'button'` | The element or component to render, e.g. `'a'` or `RouterLink` for links styled as buttons.                                                                                                                                |
| `type`     | `string`              | `'button'` | The `type` of native buttons.                                                                                                                                                                                              |
| `text`     | `string`              | `null`     | The text of the button.                                                                                                                                                                                                    |
| `title`    | `string`              | `null`     | The tooltip.                                                                                                                                                                                                               |
| `disabled` | `boolean`             | `false`    | Disables the button. Elements other than `<button>` get `aria-disabled`, `tabindex="-1"` and `.dito-button--disabled`, and their clicks are stopped before they reach other handlers, e.g. the navigation of `RouterLink`. |
| `verb`     | `string`              | `null`     | The action the button performs, e.g. `'delete'`. Adds `.dito-button--{verb}`, and labels a button without `text` with `title` and `aria-label`, e.g. `'Delete'`.                                                           |
| `subject`  | `string`              | `null`     | What the verb acts on, added to the label: `verb="add"` with `subject="Chapter"` is labelled `'Add Chapter'`.                                                                                                              |

| Slot               | Description                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| default            | The content, after `text` if both are given.                                                                                                 |
| `prefix`, `suffix` | Content before and after the text, e.g. icons. With either, the button lays out prefix, text and suffix in a grid (`.dito-button--affixed`). |

All other attributes and listeners, e.g. `@click` or `to` for `RouterLink`, go
to the rendered element.

```vue
<DitoButton text="Save" type="submit" />
<DitoButton verb="delete" subject="Review" @click="deleteReview" />
<DitoButton :as="RouterLink" to="/books" text="All books" />
```

The admin styles common verbs, e.g. `create`, `add`, `edit`, `delete` and
`remove`, with icons or labels; `@ditojs/ui` itself only adds the class.

### DitoMenuButton

A button that opens a menu of items next to it, below by default, and emits
`select` with the chosen item. It is built on
[`reka-ui`'s `DropdownMenu`](https://reka-ui.com/docs/components/dropdown-menu),
which handles mouse and keyboard: Enter, Space and ArrowDown open the menu,
the arrow keys, Home and End move between items, Escape closes it, and Tab
leaves it.

| Prop       | Type                                        | Default    | Description                                                                                                                                                                 |
| ---------- | ------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`    | `Array<{ value, label, icon?, disabled? }>` | required   | The menu items. Items with an `icon` from the [icon set](#icons) show it instead of their `label`, which becomes their title.                                               |
| `side`     | `string`                                    | `'bottom'` | The side of the button the menu opens on: `'top'`, `'right'`, `'bottom'` or `'left'`.                                                                                       |
| `align`    | `string`                                    | `'center'` | The preferred alignment of the menu with the button: `'start'`, `'center'` or `'end'`. A centered menu without room on one side aligns with the button's edge on that side. |
| `attached` | `boolean`                                   | `false`    | Joins the menu and the button into one shape, as wide as the wider of the two.                                                                                              |
| `cover`    | `boolean`                                   | `false`    | Opens the menu over the button instead of next to it.                                                                                                                       |
| `disabled` | `boolean`                                   | `false`    | Disables the button.                                                                                                                                                        |

| Event    | Payload | Description                 |
| -------- | ------- | --------------------------- |
| `select` | `item`  | An enabled item was chosen. |

The default slot is the content of the button. All other attributes, e.g.
`class`, `text` or `verb`, go to the inner [`DitoButton`](#ditobutton).

```vue
<DitoMenuButton
  text="Export"
  :items="[
    { value: 'csv', label: 'CSV' },
    { value: 'pdf', label: 'PDF', disabled: !hasPdfExport }
  ]"
  @select="item => exportBooks(item.value)"
/>
```

### DitoIcon

An icon from the [icon set](#icons), rendered as
`<i class="dito-icon dito-icon--{name}">` and colored with `currentColor`.

| Prop       | Type      | Default  | Description                         |
| ---------- | --------- | -------- | ----------------------------------- |
| `name`     | `string`  | required | The icon's name, e.g. `'calendar'`. |
| `disabled` | `boolean` | `false`  | Adds `.dito-icon--disabled`.        |

```vue
<DitoButton text="Upload cover">
  <template #prefix><DitoIcon name="upload" /></template>
</DitoButton>
```

### DitoInput

A text input with optional content before and after it, inside a
`.dito-input` wrapper. Clicking the affixes focuses the input.

| Prop                                | Type               | Default  | Description                                                                                       |
| ----------------------------------- | ------------------ | -------- | ------------------------------------------------------------------------------------------------- |
| `modelValue`                        | `string \| number` | `null`   | The value (`v-model`).                                                                            |
| `type`                              | `string`           | `'text'` | The input type.                                                                                   |
| `id`, `name`, `placeholder`         | `string`           | `null`   | Set on the input.                                                                                 |
| `title`                             | `string`           | `null`   | Set as `title` and `aria-label` of the input.                                                     |
| `disabled`, `readonly`, `autofocus` | `boolean`          | `false`  | Set on the input.                                                                                 |
| `focused`                           | `boolean`          | `false`  | Shows the input as focused (`.dito-input--focus`), e.g. while a popup that belongs to it is open. |
| `autocomplete`                      | `string`           | `'off'`  | Set on the input.                                                                                 |

| Event               | Payload | Description        |
| ------------------- | ------- | ------------------ |
| `update:modelValue` | `value` | The value changed. |

| Slot               | Description                         |
| ------------------ | ----------------------------------- |
| `prefix`, `suffix` | Content before and after the input. |

| Method              | Description                 |
| ------------------- | --------------------------- |
| `focus()`, `blur()` | Focuses or blurs the input. |

`class` goes to the wrapper; all other attributes and listeners, e.g. `min`,
`max`, `step` or `@keydown`, go to the input. Without a `size` attribute, the
input is sized to fit the longer of `min` and `max`.

```vue
<DitoInput v-model="quantity" type="number" min="1" max="99" />
```

### DitoSwitch

An on/off switch, built on `reka-ui`'s `Switch`: a button with `role="switch"`
and `[data-state='checked']` or `[data-state='unchecked']`. Inside a form, a
`name` adds a hidden checkbox that submits with it. Space and Enter toggle it,
so Enter on a switch doesn't submit a dialog.

| Prop         | Type                                | Default | Description                                                                                                                        |
| ------------ | ----------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `modelValue` | `boolean`                           | `false` | Whether it's on (`v-model`). Without it, the switch keeps its own state.                                                           |
| `id`, `name` | `string`                            | `null`  | Set on the switch.                                                                                                                 |
| `disabled`   | `boolean`                           | `false` | Disables the switch.                                                                                                               |
| `labels`     | `boolean \| { checked, unchecked }` | `false` | Shows a label inside the switch: `true` shows `'on'` and `'off'`, an object its own texts. The switch grows with the longer label. |

| Event               | Payload   | Description             |
| ------------------- | --------- | ----------------------- |
| `update:modelValue` | `checked` | The switch was toggled. |

| Slot                   | Description                                    |
| ---------------------- | ---------------------------------------------- |
| `checked`, `unchecked` | Replace the label texts, when `labels` is set. |

| Method    | Description         |
| --------- | ------------------- |
| `focus()` | Focuses the switch. |

`class` goes to the `.dito-switch` element around it; all other attributes go to
the switch, `.dito-switch__control`.

```vue
<DitoSwitch
  v-model="book.inStock"
  :labels="{ checked: 'in stock', unchecked: 'sold out' }"
/>
```

### DitoPagination

Page navigation for a number of items, built on `reka-ui`'s `Pagination`: the
range shown (`11 – 20 / 95`), previous and next buttons, and numbered page
buttons, with the first and last page and ellipses for the pages left out, which
jump ten pages. The current page's button has `[data-selected]`.

| Prop        | Type      | Default | Description                                                                             |
| ----------- | --------- | ------- | --------------------------------------------------------------------------------------- |
| `total`     | `number`  | `0`     | The number of items.                                                                    |
| `page`      | `number`  | `1`     | The current page, starting at 1 (`v-model:page`).                                       |
| `pageSize`  | `number`  | `10`    | The number of items per page. When it changes, a page beyond the last becomes the last. |
| `showTotal` | `boolean` | `true`  | Shows the range and total.                                                              |

| Event         | Payload | Description              |
| ------------- | ------- | ------------------------ |
| `update:page` | `page`  | Another page was chosen. |

The page buttons are only shown with more than one page.

```vue
<DitoPagination v-model:page="page" :total="orderCount" :pageSize="20" />
```

### DitoProgress

A progress bar, rendered as a native `<progress>` element. The admin's
[`progress`](./admin/schemas.md#progress) type shows it too.

| Prop         | Type     | Default  | Description                                              |
| ------------ | -------- | -------- | -------------------------------------------------------- |
| `value`      | `number` | `null`   | The progress. Without a value, the bar is indeterminate. |
| `min`, `max` | `number` | `0`, `1` | The values of empty and full.                            |

All attributes go to the `<progress>` element, e.g. `aria-label`.

```vue
<DitoProgress :value="job.processed" :max="job.total" aria-label="Import" />
```

### DitoDatePicker

A date field with a calendar in a popup, built on
[`reka-ui`'s `DatePicker`](https://reka-ui.com/docs/components/date-picker).
The field edits each part of the date on its own, in the order of the locale.
Focusing or clicking a part opens the calendar, as does the button next to the
field, and its header picks the month and year from lists. The values are dates
of
[`@internationalized/date`](https://react-spectrum.adobe.com/internationalized/date/),
e.g. `CalendarDate`, or `CalendarDateTime` with a `granularity` finer than
`day`, which also edits the time. While a part of the time is focused, the
popup shows a [`DitoTimePanel`](#ditotimepanel) instead of the calendar.
Readonly and disabled fields don't open the popup.

| Prop                   | Type                                      | Default   | Description                                                                            |
| ---------------------- | ----------------------------------------- | --------- | -------------------------------------------------------------------------------------- |
| `modelValue`           | `DateValue`                               | `null`    | The date (`v-model`).                                                                  |
| `id`                   | `string`                                  | –         | The id that labels point to with `for`.                                                |
| `granularity`          | `'day' \| 'hour' \| 'minute' \| 'second'` | `'day'`   | The smallest part that the field edits.                                                |
| `hourCycle`            | `12 \| 24`                                | –         | The hours of the time, or else those of the locale.                                    |
| `locale`               | `string`                                  | `'en-US'` | The locale of the field and the calendar.                                              |
| `minValue`, `maxValue` | `DateValue`                               | –         | The range of dates, which also limits the years of the list.                           |
| `disabled`, `readonly` | `boolean`                                 | `false`   | Disables the field, or keeps its value from being edited.                              |
| `placeholder`          | `string`                                  | `null`    | Shown instead of the empty parts while no part is entered and the field isn't focused. |

| Slot               | Description                                                    |
| ------------------ | -------------------------------------------------------------- |
| `prefix`, `suffix` | Content before and after the parts of the date and the button. |

All other attributes but `class` go to the field, e.g. `aria-label`, and `aria-invalid`
shows errors, as in [`DitoInput`](#ditoinput). The field emits `update:open`
when the calendar opens or closes, and looks focused while it is open. Methods:
`focus()` and `blur()`.

```vue
<DitoDatePicker
  v-model="book.publishedOn"
  locale="en-GB"
/>
```

### DitoTimeInput

A time field, built on
[`reka-ui`'s `TimeField`](https://reka-ui.com/docs/components/time-field), which
edits each part of the time on its own. Focusing or clicking a part opens a
[`DitoTimePanel`](#ditotimepanel) in a popup, as does the button next to the
field. The values are `Time`, or dates with a time of
`@internationalized/date`, whose date it keeps.

| Prop                   | Type                             | Default    | Description                                                                            |
| ---------------------- | -------------------------------- | ---------- | -------------------------------------------------------------------------------------- |
| `modelValue`           | `TimeValue`                      | `null`     | The time (`v-model`).                                                                  |
| `granularity`          | `'hour' \| 'minute' \| 'second'` | `'minute'` | The smallest part that the field edits.                                                |
| `hourCycle`            | `12 \| 24`                       | –          | The hours of the field, or else those of the locale.                                   |
| `locale`               | `string`                         | `'en-US'`  | The locale of the field.                                                               |
| `defaultPlaceholder`   | `TimeValue`                      | –          | The value that typing and picking start from without a value.                          |
| `placeholder`          | `string`                         | `null`     | Shown instead of the empty parts while no part is entered and the field isn't focused. |
| `disabled`, `readonly` | `boolean`                        | `false`    | Disables the field, or keeps its value from being edited or picked.                    |

All other attributes but `class` go to the field, also the other props of
`TimeFieldRoot`, and `aria-invalid` shows errors, as in
[`DitoInput`](#ditoinput). The field looks focused while its popup is open.
Slots: `prefix` and `suffix`, as in [`DitoDatePicker`](#ditodatepicker).
Methods: `focus()` and `blur()`.

### DitoTimePanel

The lists in the popups of [`DitoTimeInput`](#ditotimeinput) and
[`DitoDatePicker`](#ditodatepicker), one for each part of the time, with hours
from 00 to 23. Picking a value sets that part of `modelValue` and emits
`select` with its name, e.g. `'minute'`, for the field to focus that part.

| Prop          | Type                             | Default    | Description                                  |
| ------------- | -------------------------------- | ---------- | -------------------------------------------- |
| `modelValue`  | `Time \| CalendarDateTime`       | required   | The time, or a date with a time (`v-model`). |
| `granularity` | `'hour' \| 'minute' \| 'second'` | `'minute'` | The smallest part that the panel shows.      |

### TransitionHeight

A transition that animates the height of its content when it's shown or
hidden, e.g. with `v-if` or `v-show`.

| Prop      | Type      | Default | Description                                             |
| --------- | --------- | ------- | ------------------------------------------------------- |
| `enabled` | `boolean` | `true`  | Without it, the content is rendered without transition. |

```vue
<TransitionHeight>
  <div v-if="showDetails" class="bookshop-order-details">…</div>
</TransitionHeight>
```

## Helpers

```js
import { addEvents, hasSlotContent } from '@ditojs/ui'
```

The helpers the components are built with, for custom components that work
the same way.

### Buttons

#### getVerbButtonAttributes()

```js
getVerbButtonAttributes({ verb, subject = null, text = null })
```

Returns the attributes of a button that performs `verb`, as
[`DitoButton`](#ditobutton) sets them: the class
`dito-button--{verb}`, and, without `text`, a `title` and `aria-label` from
the labelized verb and the subject.

```js
getVerbButtonAttributes({ verb: 'add', subject: 'Chapter' })
// {
//   class: 'dito-button--add',
//   title: 'Add Chapter',
//   'aria-label': 'Add Chapter'
// }
```

### Elements

#### getScrollContainer()

```js
getScrollContainer(element)
```

Returns the closest ancestor of `element` that scrolls vertically, or `null`,
e.g. as the `collisionBoundary` of a popup.

#### hasErrors()

```js
hasErrors(attributes)
```

Returns whether the `aria-invalid` of `attributes` marks errors: all values
but `false` and empty ones do, as in ARIA.

### Events

#### addEvents()

```js
addEvents(targets, events, options = {})
```

Adds the handlers of `events`, an object of event types and handlers, to one
or more targets (an element, an array or a `NodeList`), and returns
`{ remove() }` to remove them all. `options` are those of
`addEventListener()`. With a `signal`, they're also removed when it aborts,
and not added if it already has.

```js
const events = addEvents(window, {
  keydown: onKeyDown,
  resize: onResize
})
// later:
events.remove()
```

### Vue

#### hasVNodeContent()

```js
hasVNodeContent(vnode)
```

Returns whether a VNode or an array of them renders anything other than
comments, e.g. those of a `v-if` that is false.

#### hasSlotContent()

```js
hasSlotContent(slot, props = {})
```

Renders a slot with `props` and returns whether it has content, see
`hasVNodeContent()`. `slot` is a slot function, e.g. `this.$slots.footer`, or
the name of a slot of the current component, which only works inside
`setup()`.

```js
hasSlotContent(this.$slots.footer, { count: 0 })
```

#### raw()

```js
raw(value)
```

Wraps `value` in an object `{ value }` that Vue never makes reactive, to keep
large or foreign objects, e.g. editor instances, in reactive state without
deep reactivity.

#### usePopupPlacement()

```js
usePopupPlacement(getElement)
```

Returns the props that place a popup of reka-ui next to its trigger, to bind
to its content component inside `setup()`: `positionStrategy: 'fixed'`, so
that scrolling panels don't clip it, and as `collisionBoundary` the closest
container that scrolls around the element that `getElement()` returns once
mounted, see `getScrollContainer()`.

```js
setup() {
  const trigger = useTemplateRef('trigger')
  return { placement: usePopupPlacement(() => trigger.value.$el) }
}
```

```pug
PopoverContent(v-bind="placement")
```

## Styles

```scss
@import '@ditojs/ui/imports.scss';
```

`@ditojs/ui/style.css` holds the styles of all components. Custom components
can match them through `@ditojs/ui/imports.scss`, which only defines
variables, functions, mixins and placeholders, and emits no CSS by itself. In
custom admin components, use `@ditojs/admin/imports.scss`, which includes it.

### CSS classes

The components follow BEM: blocks are named `.dito-{block}`, their elements
`.dito-{block}__{element}`, and modifiers, including states,
`.dito-{block}--{modifier}`, e.g. `.dito-button--disabled`,
`.dito-input--focus` or `.dito-menu-button__item--icon`.

Besides the classes of the components, the styles define:

| Class           | Description                                                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.dito-buttons` | A row of buttons. Modifiers: `--round` for round buttons, `--small` for tighter spacing, `--toolbar` for toolbar buttons. Elements: `__group` to group buttons with a gap between groups. |
| `.dito-chevron` | A chevron that rotates when `.dito-chevron--open`, e.g. in front of collapsible titles.                                                                                                   |
| `.dito-resize`  | A resize handle in the bottom-right corner of a positioned element.                                                                                                                       |

### Variables

The variables of `_settings.scss`, with these groups:

| Group               | Variables                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Colors              | `$color-dark-offset`, `$color-light-offset` (how much darker the dark and light greys are), `$color-black`, `$color-darkest`, `$color-darker`, `$color-dark`, `$color-grey`, `$color-light`, `$color-lighter`, `$color-lightest`, `$color-white`, `$color-active`, `$color-highlight`, `$color-success`, `$color-warning`, `$color-error`, `$color-text`, `$color-text-inverted`, `$color-placeholder`, `$color-disabled`, `$color-shadow` |
| Sizes               | `$input-height`, `$input-height-factor`, `$input-padding`, `$input-padding-ver`, `$input-padding-hor`, `$chevron-indent`, `$focus-ring-padding`, `$focus-ring-height`                                                                                                                                                                                                                                                                      |
| Borders and shadows | `$border-radius`, `$border-color`, `$border-width`, `$border-style`, `$shadow-window`, `$shadow-focus`                                                                                                                                                                                                                                                                                                                                     |
| Buttons             | `$button-color`, `$button-color-hover`, `$button-color-active`, `$button-color-active-hover`, `$button-color-active-border`, `$button-round-padding`, `$button-round-padding-ver`, `$button-round-padding-hor`                                                                                                                                                                                                                             |
| Selects             | `$select-arrow-width`, `$select-arrow-size`, `$select-arrow-bottom`, `$select-arrow-right`                                                                                                                                                                                                                                                                                                                                                 |
| Other               | `$z-index-popup`, `$ease-out-quart`, `$ease-out-quint`, `$ease-out-circ`, `$ease-out-elastic`, `$math-sqrt2`                                                                                                                                                                                                                                                                                                                               |

### Mixins

| Mixin                                                                       | Description                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `focus-ring($color: null, $inset: false)`                                   | The focus ring of keyboard-focused elements, drawn as a shadow that doesn't affect the layout. Pass `$color` on backgrounds of `$color-active`, and `$inset: true` to draw it inside the element.                                       |
| `focus-ring-line($color: null)`                                             | The focus ring around a chevron and its text, padded with `$focus-ring-padding` and as high as their line. The element needs to be positioned.                                                                                          |
| `button-active`                                                             | The look of active buttons, e.g. selected ones.                                                                                                                                                                                         |
| `scroll-mask`                                                               | Scrolls sideways without a scrollbar, and fades out the sides that the modifiers `--masked-start` and `--masked-end` mark.                                                                                                              |
| `arrow($size: $select-arrow-size, $direction: 'down', $position: absolute)` | A rotated border arrow, e.g. for selects, pointing `'up'`, `'down'`, `'left'` or `'right'`.                                                                                                                                             |
| `ellipsis`                                                                  | Cuts text off with an ellipsis on one line.                                                                                                                                                                                             |
| `user-select($select: none)`                                                | Sets `user-select` and `-webkit-user-drag`.                                                                                                                                                                                             |
| `user-drag($drag: none)`                                                    | Sets `-webkit-user-drag`.                                                                                                                                                                                                               |
| `reset`                                                                     | Resets the default styles of headings, form elements, links, lists and tables inside the element.                                                                                                                                       |
| `browser-query($browsers)`                                                  | Applies its content only in the given browsers, by the `data-agent-browser`, `data-agent-platform` and `data-agent-version` attributes that the admin sets on `.dito-root`. Takes names or maps of `browser`, `platform` and `version`. |

### Placeholders

Use with `@extend`:

| Placeholder                              | Description                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `%field`                                 | Border, padding and background of fields.                                                                              |
| `%field--has-errors`, `%field--disabled` | The looks of fields with errors and of disabled fields, for the block's own `--has-errors` and `--disabled` modifiers. |
| `%field--readonly`                       | Read-only values that read as text, aligned with their label.                                                          |
| `%input`                                 | `%field` with placeholder and focus styles of text inputs.                                                             |
| `%input--has-errors`                     | `%field--has-errors` that also shows while the input has focus.                                                        |
| `%input--borderless`                     | Height and alignment of inputs without border, e.g. checkboxes, to line up with bordered ones.                         |
| `%button--disabled`                      | The disabled look of buttons.                                                                                          |
| `%button--plain`                         | A button without the look of one, e.g. an icon or a text link.                                                         |
| `%icon--{name}`                          | One of the [icons](#icons), as a mask in `currentColor`, e.g. in a `::before`.                                         |
| `%popup`                                 | The `z-index` of popups, menus and lists.                                                                              |
| `%popup--animated`                       | `%popup` with the panel and enter animation of larger popups, e.g. calendars. Menus and lists open at once.            |

### Functions

| Function                                                               | Description                                                    |
| ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| `rounded($value, $precision: 1)`                                       | Rounds to `$precision` decimals.                               |
| `string-replace($string, $search, $replace: null, $replaceAll: false)` | Replaces the first or all occurrences of `$search`.            |
| `string-to-list($string, $separator: ' ', $startAt: 1)`                | Splits a string into a list, from the character at `$startAt`. |
| `nth-selector($selector, $index)`, `last-selector($selector)`          | Returns a part of a compound selector.                         |

### Icons

The icons are available as [`DitoIcon`](#ditoicon) with their
`name`, as the CSS classes `.dito-icon--{name}`, and in SCSS as the
placeholders `%icon--{name}` and the list `$icons`:

`add`, `align-center`, `align-justify`, `align-left`, `align-right`,
`alternate`, `archive-download`, `archive-upload`, `arrow`, `at-sign`,
`blockquote`, `bold`, `bookmark`, `bullet-list`, `calendar`, `chevron`,
`chevrons`, `clear`, `clock`, `code-block`, `code`, `command`, `copy`,
`credit-card`, `crop`, `dollar-sign`, `drag`, `edit`, `ellipsis`, `footnotes`,
`hash`, `heading-1`, `heading-2`, `heading-3`, `heart`, `home`,
`horizontal-rule`, `image`, `info`, `italic`, `link`, `lock`, `mail`, `menu`,
`ordered-list`, `paperclip`, `paragraph`, `paste`, `percent`, `redo`, `refresh`,
`remove`, `resize`, `search`, `settings`, `sidebar`, `small`, `strike`,
`subscript`, `superscript`, `tag`, `trash`, `type`, `underline`, `undo`,
`upload`.

```scss
@import '@ditojs/ui/imports.scss';

.bookshop-wishlist-button::before {
  @extend %icon--heart;
}
```

### Transitions

The styles include the transition `dito-fade`, and the animations
`dito-slide-enter` and `dito-slide-leave` for elements that slide open and
closed. Set `transform-origin` where they are used. `TransitionHeight` uses
them with the transition `dito-height`.
