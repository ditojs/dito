import type { Component as VueComponent } from 'vue'
import type { Html } from '@ditojs/utils'
import type { SetOptional } from 'type-fest'
import type { LoadableSchemas } from '../utils/types.ts'
import type {
  ItemEventHandler,
  SchemaContext,
  SchemaValue,
  SchemaValueCallback,
  ToggleEventHandler
} from './context.ts'
import type { Columns, FormSchema, ResolvableForm } from './form.ts'
import type { Resource } from './api.ts'
import type {
  ButtonSchema,
  CheckboxesSchema,
  CheckboxSchema,
  CodeSchema,
  ColorSchema,
  ComponentSchema,
  DateSchema,
  InputSchema,
  LabelSchema,
  ListSchema,
  MarkupSchema,
  MultiselectSchema,
  NumberSchema,
  ObjectSchema,
  PanelSchema,
  ProgressSchema,
  RadioSchema,
  SectionSchema,
  SelectSchema,
  SliderSchema,
  SpacerSchema,
  SwitchSchema,
  TextareaSchema,
  TreeListSchema,
  TreeObjectSchema,
  UploadSchema,
  ValueSchema
} from './types.ts'

export interface SchemaToggle<$Item = any> {
  /**
   * Called when a collapsible schema is collapsed or
   * expanded. The `collapsed` property on the context
   * indicates the new state.
   */
  onToggle?: ToggleEventHandler<$Item>
}

/**
 * The handlers of native events of the input element, e.g. `onKeydown()`. The
 * ones left out are events that schemas emit themselves.
 */
type NativeEventHandlers<$Item> = {
  [
    $Name in Exclude<
      keyof HTMLElementEventMap,
      'change' | 'error' | 'input' | 'load' | 'toggle'
    > as `on${Capitalize<$Name>}`
  ]?: ItemEventHandler<$Item>
}

/** The schema settings shared by all fields. */
export interface FieldSchemaBase<$Item>
  extends SchemaBase<$Item>,
    NativeEventHandlers<$Item> {
  /**
   * Only displays the field if the schema value is `true`.
   */
  if?: SchemaValue<$Item, {}, boolean>

  /**
   * Validates values that aren't empty, together with the other validations,
   * and receives the value after `formatValue()`. Return `false` to fail with
   * "is invalid", or a message to fail with, e.g. `'must have 13 digits'`.
   */
  validate?: (context: SchemaContext<$Item>) => boolean | string | void

  /**
   * Value used when the field's key is absent from the
   * data object.
   */
  default?: SchemaValue<$Item>
  /**
   * Computes and sets the field value reactively, also
   * when the field isn't rendered, unless its `if`
   * evaluates to `false`. If the callback returns
   * `undefined`, the current value is preserved. The
   * value is computed into the data, which is what is
   * displayed and saved. As the callback runs whenever
   * the data it reads changes, it should only return a
   * value and not change data.
   *
   * As it doesn't depend on the field's component, the
   * context's members that depend on components, e.g.
   * `sourceQuery`, refer to the form, view or dialog that
   * holds the data, not to the field.
   *
   * Reading `context.options` waits while the options
   * load, and is `undefined` when the load fails or its
   * data resolves to nothing, so use `options?.`.
   */
  computeValue?: SchemaValueCallback<$Item>
  /**
   * Custom CSS class(es) added to the field's container
   * element. Accepts a string or an object of class-boolean
   * pairs.
   */
  class?: string | Record<string, boolean>
  /**
   * Forces a layout line break before, after, or on
   * both sides of the field.
   */
  break?: 'before' | 'after' | 'both'

  /**
   * The label of the field.
   *
   * @defaultValue The title-cased field name.
   */
  label?: SchemaValue<$Item, {}, SchemaLabel | boolean>

  /**
   * The width of the field. The value can either be given in percent
   * (e.g. '20%' or a value between 0 and 1), as a fraction (e.g. '1/3'), in
   * CSS units (e.g. '200px' or 'calc(50% - 8px)'), or as 'auto' to have the
   * width depend on its contents or as 'fill' to fill left over space. A
   * leading '>' lets the field grow beyond its width, and '<' shrink below it
   * (e.g. '>50%'). A line will contain multiple fields until their widths
   * exceed 100%.
   */
  width?: SchemaValue<
    $Item,
    {},
    | 'fill'
    | number
    | `${'' | '>' | '<'}${
        | 'auto'
        | `${number}${string}`
        | `${'calc' | 'clamp' | 'max' | 'min'}(${string})`
      }`
  >

  /**
   * The vertical position of the field in its line, when it shares the
   * line with taller fields.
   *
   * @defaultValue `'top'`
   */
  align?: SchemaValue<$Item, {}, 'top' | 'center' | 'bottom'>

  /**
   * Whether the field is visible.
   *
   * @defaultValue `true`
   */
  visible?: SchemaValue<$Item, {}, boolean>

  /**
   * Whether to exclude the field's value from the serialized data
   * sent to the server. Changes of excluded values aren't edits
   * that make the data dirty.
   *
   * @defaultValue `false`, `true` for sources with their own
   * resource, buttons, labels and spacers
   */
  exclude?: SchemaValue<$Item, {}, boolean>

  /**
   * Whether the field is required.
   * @defaultValue `false`
   */
  required?: SchemaValue<$Item, {}, boolean>

  /**
   * Whether the value is read only.
   *
   * @defaultValue `false`
   */
  readonly?: SchemaValue<$Item, {}, boolean>

  /**
   * Whether to autofocus the field.
   * @defaultValue `false`
   */
  autofocus?: SchemaValue<$Item, {}, boolean>

  /**
   * The id of the element that labels the field, for fields without their
   * own label, set as `aria-labelledby` of the input.
   */
  labelledBy?: SchemaValue<$Item, {}, string>

  /**
   * Whether the field can be cleared.
   * @defaultValue `false`
   */
  clearable?: SchemaValue<$Item, {}, boolean>

  /**
   * Specifies a short hint intended to aid the user
   * with data entry when the input has no value.
   */
  placeholder?: SchemaValue<$Item, {}, string>

  /**
   * Info displayed near the field label, as text or HTML.
   */
  info?: SchemaValue<$Item, {}, TextOrHtml>

  /**
   * The minimum length of text values, in characters. `1` rejects `''`, but
   * not `null`, which only `required` rejects.
   */
  minLength?: SchemaValue<$Item, {}, number>

  /**
   * The maximum length of text values, in characters, validated and set as
   * the `maxlength` of text inputs.
   */
  maxLength?: SchemaValue<$Item, {}, number>

  /**
   * A regular expression that text values need to match, like the `pattern`
   * of the server's model properties, e.g. `/^[A-Z]{2}$/` or `'^[A-Z]{2}$'`.
   */
  pattern?: SchemaValue<$Item, {}, string | RegExp>

  /**
   * The minimum number of items of lists and fields with multiple values.
   * `required` on these implies `minItems: 1`.
   */
  minItems?: SchemaValue<$Item, {}, number>

  /**
   * The maximum number of items of lists and fields with multiple values.
   */
  maxItems?: SchemaValue<$Item, {}, number>

  /**
   * The `autocomplete` attribute of the input field: `'off'` to disable it,
   * or a standard value like `'username'` or `'shipping street-address'`.
   */
  autocomplete?: SchemaValue<$Item, {}, AutoFill>

  /**
   * Specifies a function which transforms the edited
   * value into a display format before it is passed
   * to the component for rendering.
   */
  formatValue?: SchemaValueCallback<$Item, {}, any>
  /**
   * Whether the field is disabled.
   *
   * @defaultValue `false`
   */
  disabled?: SchemaValue<$Item, {}, boolean>

  /**
   * Specifies a function which parses the field
   * value when it changes, transforming the raw
   * input before it is written into the data.
   */
  parseValue?: SchemaValueCallback<$Item, {}>

  /**
   * Specifies a function which converts the stored value to the
   * edited value, when data is loaded, merged from the response
   * of a save, reset with `resetItem(data)`, merged with
   * `mergeItem(data)`, pasted or read from the filters in the
   * query, after the type's own conversion.
   */
  deserializeValue?: SchemaValueCallback<$Item, {}>

  /**
   * Specifies a function which converts the edited value for
   * the server and the clipboard, after the type's own
   * conversion but before exclusion. Returning `undefined`
   * leaves out the value's key. Virtual fields write the
   * actual values into `serializedItem` in the context and
   * return nothing, which keeps their edits counting, unlike
   * `exclude: true`.
   */
  serializeValue?: SchemaValueCallback<$Item, {}>

  /**
   * The property key used to identify the field in data objects.
   * Auto-assigned from the field's key if not provided.
   */
  name?: string

  /**
   * Called when the input element receives focus.
   */
  onFocus?: ItemEventHandler<$Item>
  /**
   * Called when the input element loses focus.
   */
  onBlur?: ItemEventHandler<$Item>
}

/**
 * The schema settings shared by lists, objects and trees. Callbacks about the
 * items receive `$Item`, those about the source the `$Parent` that holds it.
 */
export interface SourceSettings<$Item, $Parent = any> {
  /**
   * The form schema used for editing items.
   */
  form?: ResolvableForm<$Item>
  /**
   * Multiple form schemas keyed by item type, for
   * sources with polymorphic content.
   */
  forms?: LoadableSchemas<FormSchema>
  /**
   * The label given to items. If no itemLabel is given,
   * the default is the 'name' property of the item,
   * followed by the label of the form (plus item id)
   * and other defaults.
   * Callbacks return text, or `html` values for HTML.
   */
  itemLabel?:
    | SchemaLabel
    | SchemaValueCallback<$Item, {}, SchemaLabel | null | undefined>
    | false
  /**
   * The columns displayed in the table. Can be an array
   * of property names or an object with column schemas.
   */
  columns?: Columns<$Item, $Parent> | Extract<keyof $Item, string>[]
  /**
   * Buttons that switch the scope of the list. A scope with `filter` sends
   * the argument of each filter by its name, as `filter=name:args`, and
   * one without lists all records. `filter` can also be a callback that
   * returns the filters, e.g. `({ user }) => ({ author: user.id })`. `order`
   * sets the order of the list, as in `'title desc'`. The first scope, or
   * the one with `defaultScope: true`, is selected by default.
   */
  scopes?:
    | string[]
    | {
        [scopeName: string]:
          | {
              label?: string
              hint?: string
              filter?: SchemaValue<
                $Parent,
                {},
                Record<string, unknown> | null | undefined
              >
              order?: string
              defaultScope?: boolean
            }
          | string
      }
  /**
   * Use a Vue component to render the items.
   */
  component?: Resolvable<VueComponent>
  /**
   * Custom render function for items, returning text, a number, or HTML
   * created with the `html` template of `@ditojs/utils`.
   */
  render?: SchemaValueCallback<
    $Item,
    {},
    TextOrHtml | number | null | undefined
  >
  /**
   * Maximum nesting depth for nested sources.
   *
   * @defaultValue `1`
   */
  maxDepth?: number
  /** Buttons for the source. */
  buttons?: Buttons<$Parent>
  /**
   * The key under which primitive values are wrapped in objects, so that the
   * source's forms can edit them, e.g. `'value'` for a list of strings. Routed
   * forms can't `mutate` them.
   */
  wrapPrimitives?: string
  /**
   * Whether the forms of the source's items directly mutate the source's data
   * instead of editing a copy that is applied when submitting. Their edits
   * make the data of the parent dirty right away, and their `isDirty` is the
   * parent's.
   *
   * @defaultValue `false`
   */
  mutate?: boolean
  /**
   * URL path for the source items.
   */
  path?: string
  /**
   * The property name used as the item's unique
   * identifier.
   *
   * @defaultValue `'id'`
   */
  idKey?: string
  /**
   * The fields of the inlined form. When defined, items are
   * edited inline rather than navigating to a separate
   * page.
   */
  fields?: Fields<$Item>
  /**
   * The tabs of the inlined form of `fields`.
   */
  tabs?: FormSchema<$Item>['tabs']
  /**
   * Renders the inlined form of `fields` with reduced spacing.
   *
   * @defaultValue `false`
   */
  compact?: boolean
  /**
   * Enables copy/paste of all loaded items in lists, and of the form in
   * objects, unless the form sets its own `clipboard`. Not supported in lists
   * with their own `resource`, and in tree lists.
   */
  clipboard?: ClipboardConfig
  /**
   * The number of items displayed per page. When not provided, all items are
   * rendered.
   */
  paginate?: SchemaValue<$Parent, {}, number>
  /**
   * The default page number for paginated sources.
   */
  page?: number
  /**
   * Whether to display items inline in an expandable form rather
   * than navigating to a separate page. Also implicitly `true`
   * when `fields` is defined on the schema.
   *
   * @defaultValue `false`
   */
  inlined?: boolean
  /**
   * Whether to add a button to create list items.
   *
   * @defaultValue `false`
   */
  creatable?: SchemaValue<
    $Parent,
    {},
    | boolean
    | {
        label?: string
        /**
         * Returns additional query parameters to include in the
         * URL when navigating to the create form.
         */
        query?: (context: SchemaContext) => Record<string, any>
      }
  >
  /**
   * Whether to add edit buttons next to the list items.
   *
   * @defaultValue `false`
   */
  editable?: SchemaValue<$Parent, {}, boolean>
  /**
   * Whether to add delete buttons next to the list items.
   *
   * @defaultValue `false`
   */
  deletable?: SchemaValue<$Parent, {}, boolean>
  /**
   * The column used for the order resulting from dragging around list entries
   * when the `draggable` property of the list schema is set to `true`. Items
   * are numbered when the data is loaded, and when they are added, removed or
   * reordered.
   */
  orderKey?: string
  /**
   * Whether the items can be reordered by the user. Set the `orderKey` property
   * if you want the order to be persisted into a column.
   * @defaultValue `false`
   */
  draggable?: SchemaValue<$Parent, {}, boolean>
  /**
   * Whether an inlined form is collapsible.
   * @defaultValue `false`
   */
  collapsible?: SchemaValue<$Parent, {}, boolean>
  /** Whether the inlined form is collapsed. */
  collapsed?: SchemaValue<$Parent, {}, boolean>
  /**
   * Resource configuration for loading data from the
   * API.
   */
  resource?: Resource
  /**
   * The name of a view to reference for form schemas and
   * editing navigation.
   */
  view?: string
}

export type SchemaOptionsOption<$Value> =
  | { label: string; value: $Value }
  | $Value

// Without a value, there are no options:
type LoadedOptions<$Option> = OrPromiseOf<
  SchemaOptionsOption<$Option>[] | null | undefined
>

export type SchemaOptions<$Item, $Option = any> =
  | SchemaOptionsOption<$Option>[]
  // The short form of `{ data }`:
  | SchemaValueCallback<
      $Item,
      {},
      SchemaValue<$Item, {}, LoadedOptions<$Option>>
    >
  | {
      /**
       * The function which is called to load the options.
       * Can be a double-function: the outer function
       * receives the `SchemaContext` and returns an inner
       * function that is called to fetch the actual data,
       * enabling reactive dependency tracking.
       *
       * The options are loaded independently of the
       * field's component, also for computes, so the
       * context's members that depend on components, e.g.
       * `sourceQuery`, refer to the form, view or dialog that
       * holds the data, not to the field.
       */
      data?: SchemaValue<
        $Item,
        {},
        SchemaValue<$Item, {}, LoadedOptions<$Option>>
      >
      /**
       * Either the key of the option property which should be treated as
       * the option label or a function returning the option label.
       *
       * @defaultValue `'label'` when no label is supplied and the options are
       * objects
       */
      label?:
        keyof $Option | SchemaValueCallback<$Item, { option: $Option }, string>
      /**
       * Either the key of the option property which should be
       * treated as the value or a function returning the option
       * value.
       *
       * @defaultValue The key of `relate` when it is set, `'id'` for
       * `relate: true`, otherwise `'value'` when the options are objects.
       */
      value?: keyof $Option | SchemaValueCallback<$Item, { option: $Option }>
      /**
       * Either the key of the option property which holds the option's
       * group or a function returning the option's group. Selects and
       * multiselects show the groups in their dropdowns, radio buttons and
       * checkboxes list each group in a fieldset with the group as its
       * legend.
       */
      group?:
        keyof $Option | SchemaValueCallback<$Item, { option: $Option }, string>
      /**
       * Custom equality function for matching a value to an
       * option. Receives a context with `value` and `option`.
       */
      equals?: (
        context: SchemaContext & {
          value: any
          option: $Option
        }
      ) => boolean
      /**
       * The data path of the options in the edited data, relative to
       * the item the field sits in, or absolute with a leading
       * `/`. `..` navigates up, `/` into nested properties.
       *
       * @example Sibling data
       * ```js
       * // Form data: { tags: [...], selectedTags: [...] }
       * selectedTags: {
       *   type: 'checkboxes',
       *   relate: true,
       *   options: { dataPath: 'tags' }
       * }
       * ```
       *
       * @example Parent data
       * ```js
       * // Root data: { categories: [...], items: [{ category: ... }] }
       * // Inside a form for items:
       * category: {
       *   type: 'select',
       *   options: { dataPath: '/categories' }
       * }
       * ```
       */
      dataPath?: string
    }

/**
 * The schema settings shared by fields that select from options, e.g.
 * selects, radios and checkboxes.
 */
export interface SelectionSettings<$Item, $Option = any> {
  /** The available options for selection. */
  options?: SchemaOptions<$Item, $Option>
  /**
   * Treats options as related objects: the full object is used during
   * editing, but only its id is sent on save. `true` relates by `id`, a
   * string by the key of the id that it names, e.g. `relate: 'code'`.
   */
  relate?: boolean | string
  /**
   * Whether the selected option can be edited by navigating
   * to its form in the view of `view`. Radio buttons and checkboxes
   * show an edit button for each of their options.
   */
  editable?: SchemaValue<$Item, {}, boolean>
  /**
   * The name of a view to reference for form schemas and
   * editing navigation.
   */
  view?: string
}

/** The schema settings shared by numbers, sliders and progress bars. */
export interface NumberSettings<$Item> {
  /**
   * The minimum value.
   */
  minimum?: SchemaValue<$Item, {}, number>

  /**
   * The maximum value.
   */
  maximum?: SchemaValue<$Item, {}, number>

  /**
   * The minimum and maximum value.
   */
  range?: SchemaValue<$Item, {}, [number, number] | null | undefined>
  /**
   * When defined, buttons with up and down arrows are added next to the input
   * field. Which when pressed will add or subtract `step` from the value.
   */
  step?: SchemaValue<$Item, {}, number>
  /**
   * The maximum amount of decimals allowed, validated on input.
   */
  decimals?: SchemaValue<$Item, {}, number>
}

/** The schema settings shared by text inputs and textareas. */
export interface TextSettings<$Item> {
  /**
   * Whether to trim whitespace from the value.
   */
  trim?: boolean
  /**
   * Whether to store no value as `null`. `false` stores `''` instead, for
   * properties that aren't `nullable` on the server.
   *
   * @defaultValue `true`
   */
  nullable?: boolean
}

/**
 * Text, or HTML created with the `html` template of `@ditojs/utils`. Strings
 * and `{ text }` are escaped, only `Html` renders tags.
 */
export type TextOrHtml =
  | string
  | Html
  | { text: string | Html }

/** A label as text or HTML, with optional affixes. */
export type SchemaLabel =
  | TextOrHtml
  | {
      text?: string | Html | null
      prefix?: OrArrayOf<SchemaAffix>
      suffix?: OrArrayOf<SchemaAffix>
    }

/**
 * Text, HTML created with the `html` template of `@ditojs/utils`, or an object
 * that describes the content of the affix.
 */
export type SchemaAffix<$Item = any> =
  | string
  | Html
  | ({
      /** Conditionally display the affix. */
      if?: SchemaValue<$Item, {}, boolean>
      /** Classes added to the affix. */
      class?: string
      /** Styles added to the affix. */
      style?: string | Partial<CSSStyleDeclaration>
      /**
       * Only show the affix while the input is hovered, in place of the other
       * affixes of its side, e.g. the clear button.
       */
      hover?: boolean
    } & (
      | {
          type?: 'text'
          /** Text, or HTML created with the `html` template. */
          text: string | Html
          /** The element to render the text in, `'div'` if not set. */
          as?: string
        }
      | {
          type: 'icon'
          /** The name of the icon. */
          name: string
          disabled?: boolean
        }
      | {
          type: 'spinner'
          /** The CSS size of the spinner. */
          size?: string
          /** The CSS color of the spinner. */
          color?: string
        }
      | {
          type: 'component'
          component: VueComponent
          /** The props passed to the component. */
          props?: Record<string, any>
        }
      | {
          type: 'button'
          /** The text of the button, unless it shows an icon. */
          text?: string
          /** The name of an icon of `@ditojs/ui`, shown instead of the text. */
          icon?: string
          /** The tooltip of the button. */
          title?: string
          disabled?: boolean
          /** Called with the context of the field. */
          onClick?: ItemEventHandler<$Item>
        }
    ))

/** The schema settings of fields with a prefix and a suffix. */
export interface AffixSettings<$Item> {
  /**
   * Prefix content displayed before the input.
   */
  prefix?: OrArrayOf<SchemaAffix<$Item>>
  /**
   * Suffix content displayed after the input.
   */
  suffix?: OrArrayOf<SchemaAffix<$Item>>
}

/**
 * The settings of `value` fields, which resolve their value from `data` or
 * `dataPath`, unless they compute it with `computeValue()`.
 */
export interface DataSettings<$Item> {
  /**
   * The value, or a callback that returns it, also asynchronously, or a
   * function that loads it, e.g. `({ item: { id } }) => () => load(id)`, so
   * it only loads again when the values that the callback reads change.
   */
  data?: SchemaValue<$Item, {}, {} | null>
  /**
   * The data path of the value, relative to the item the field sits in, e.g.
   * `'shelf/name'`, or absolute with a leading `/`.
   */
  dataPath?: string
}

/**
 * Properties shared by field schemas, views and forms: their panels, and
 * the `change` and `input` events, which bubble through them.
 */
export interface SchemaBase<$Item> {
  /**
   * Panel schemas rendered in the sidebar. Panels share
   * the parent's data unless their schema defines its
   * own `data` property.
   */
  panels?: LoadableSchemas<PanelSchema<$Item>>

  /**
   * Called after a value change is committed. Fires
   * after all reactive updates have propagated, once the
   * values derived from the change are written, including
   * the ones that depend on options to load. Bubbles to
   * parent schemas — return `false` to stop propagation.
   */
  onChange?: ItemEventHandler<$Item>
  /**
   * Called for each edit that changes the value, e.g. per keystroke, while
   * {@link SchemaBase.onChange} is called once the edit is done. Bubbles to
   * the schemas above like `onChange`, unless a handler returns `false`.
   */
  onInput?: ItemEventHandler<$Item>
}

/**
 * The base of views and forms, also used by inlined and dialog forms.
 */
export interface RouteSchemaBase<$Item = any> extends SchemaBase<$Item> {
  /**
   * Called when the schema's component tree is set up.
   */
  onInitialize?: ItemEventHandler<$Item>
  /**
   * Called once when the schema component is unmounted
   * from the DOM.
   */
  onDestroy?: ItemEventHandler<$Item>
  /**
   * Called after the data of the form, or of a list or object with its own
   * `resource` inside it, has been fetched from the API. Fires after all
   * reactive updates have propagated, once the values derived from the data
   * are written, including the ones that depend on options to load.
   */
  onLoad?: ItemEventHandler<$Item>
  /**
   * Called when a button inside is clicked, as clicks bubble to the schemas
   * above the button.
   */
  onClick?: ItemEventHandler<$Item>
  /**
   * Enables copy/paste for the data. Set to `true`
   * for default behavior or provide custom
   * copy/paste handlers. Pasting writes the copied
   * values into the item, which keeps its id and
   * position. The items of its lists are added as new
   * items with new temporary ids, and lists with their
   * own resource are left out.
   */
  clipboard?: ClipboardConfig
  /**
   * Whether to use a wider content area.
   *
   * @defaultValue `false`
   */
  wide?: SchemaValue<$Item, {}, boolean>
  /**
   * Custom breadcrumb text shown in page navigation.
   *
   * @defaultValue The label, in forms after the verb of `edit` or `create`,
   * e.g. `'Edit Book'`.
   */
  breadcrumb?: string
  buttons?: Buttons<$Item>
  /**
   * Conditionally display this view or form.
   */
  if?: SchemaValue<$Item, {}, boolean>
}

export type ClipboardConfig =
  | boolean
  | {
      /**
       * The name that marks copies, instead of the name of the form or
       * list, or of the list or object of the items of a form. Copies only
       * paste where the names match.
       */
      name?: string
      copy?: (context: SchemaContext) => unknown
      /**
       * Receives the copied data as `clipboardItem`, and
       * returns the data to paste.
       */
      paste?: (context: SchemaContext) => unknown
      /**
       * Whether to also download the data with its files as a zip, and
       * upload such a zip again, e.g. into another installation. `filename`
       * names the zip, by default after the form and item label.
       *
       * @defaultValue `false`
       */
      interchange?:
        | boolean
        | {
            filename?:
              | string
              | ((context: SchemaContext) => OrPromiseOf<string | null>)
          }
    }

type NonSectionField<$Item = any> = SchemaByType<$Item>[Exclude<
  keyof SchemaByType,
  'section' | 'panel' | 'unknown'
>]

export type Field<$Item = any> =
  | NonSectionField<$Item>
  | SectionSchema<$Item>
  | PanelSchema<$Item>

/**
 * Source fields (list, object, tree) that contain nested
 * items with their own item type, in a parent item.
 */
export type SourceField<$Item = any, $Parent = any> = SchemaByType<
  $Item,
  $Parent
>[SourceType]

// Only sources have `columns`, also those that apps define:
type SourceType = {
  [K in keyof SchemaByType]: 'columns' extends keyof SchemaByType[K]
    ? K
    : never
}[Exclude<keyof SchemaByType, 'unknown'>]

type NonSourceType = Exclude<
  keyof SchemaByType,
  SourceType | 'section' | 'panel' | 'unknown'
>

type NonSourceField<$Item = any> = SchemaByType<$Item>[NonSourceType]

type NonUploadField<$Item = any> = SchemaByType<$Item>[Exclude<
  NonSourceType,
  'upload'
>]

/**
 * Fields that don't have an options mixin (excludes
 * select, multiselect, and source fields like list/object/tree).
 */
type NonOptionField<$Item = any> = SchemaByType<$Item>[Exclude<
  NonSourceType,
  'select' | 'multiselect'
>]

/**
 * Select/multiselect with a typed `$Option` for option callbacks.
 */
type OptionField<$Item, $Option> =
  | SelectSchema<$Item, $Option>
  | MultiselectSchema<$Item, $Option>

/**
 * Defines the fields of a form or view.
 *
 * When you provide an `$Item` type, each field key must match
 * a property on that type, and callbacks receive a typed `item`
 * whose type depends on that property:
 *
 * - **Regular data fields** (e.g. `title: string`): callbacks
 *   receive the full parent item type.
 * - **Array fields** (e.g. `entries: Entry[]`): the forms, columns
 *   and labels of lists and trees use the array element type
 *   (`Entry`), other callbacks the full parent item type.
 * - **UI-only keys** (e.g. `viewButton: never`): for fields
 *   like buttons, spacers, or sections that exist only in the UI
 *   and are not actual data fields. Declare these keys as `never`.
 *   They are omitted from `item` in callbacks.
 *
 * Only keys defined in `$Item` are allowed. Unknown keys are a
 * type error.
 *
 * @example
 * ```ts
 * type Entry = { id: number; title: string }
 *
 * type Item = {
 *   title: string
 *   entries: Entry[]
 *   viewButton: never   // UI-only key for a button
 *   details: never      // UI-only key for a section
 * }
 *
 * const fields: Fields<Item> = {
 *   // regular data field — callbacks receive Item
 *   title: { type: 'text' },
 *
 *   // array field — callbacks in the form receive Entry, not Item
 *   entries: {
 *     type: 'list',
 *     form: {
 *       type: 'form',
 *       fields: {
 *         title: {
 *           type: 'text',
 *           // item is typed as Entry, not Item
 *           onChange({ item }) { console.log(item.title) }
 *         }
 *       }
 *     }
 *   },
 *
 *   // UI-only key — item omits viewButton and details
 *   viewButton: {
 *     type: 'button',
 *     onClick({ item }) { ... }
 *   },
 *
 *   // UI-only key — sections group fields from the parent item
 *   details: {
 *     type: 'section',
 *     fields: {
 *       title: { type: 'text' }
 *     }
 *   }
 * }
 * ```
 */
export type Fields<$Item = any> = 0 extends 1 & $Item
  ? Record<string, Field>
  : {
      // `Partial` instead of `?`, which would allow `undefined` in records:
      [K in keyof Partial<$Item>]: [$Item[K]] extends [never]
        ? // Sections and panels that share the data of their schema.
          NonSectionField<$Item> | SectionSchema<$Item> | PanelSchema<$Item>
        : unknown extends $Item[K]
          ? // Values of type `any` or `unknown` can be edited by any field.
            | NonUploadField<$Item>
            | UploadSchema<$Item, any>
            | SourceField<any, $Item>
            | SectionSchema<$Item, any>
            | PanelSchema<$Item>
          : NonNullable<$Item[K]> extends (infer E)[]
            ?
                | NonUploadField<$Item>
                | UploadSchema<$Item, E[]>
                // Lists of primitive values edit them wrapped in objects under
                // the key given by `wrapPrimitives`.
                | SourceField<
                    E extends Record<string, any> ? E : Record<string, E>,
                    $Item
                  >
            : NonNullable<$Item[K]> extends Record<string, any>
              ?
                  | NonOptionField<$Item>
                  | OptionField<$Item, NonNullable<$Item[K]>>
                  | SourceField<NonNullable<$Item[K]>, $Item>
                  | SectionSchema<$Item, NonNullable<$Item[K]>>
              :
                  | NonSectionField<$Item>
                  | SectionSchema<$Item>
    }

interface BuiltInSchemaByType<$Item = any, $Parent = any> {
  'button': ButtonSchema<$Item>
  'checkbox': CheckboxSchema<$Item>
  'checkboxes': CheckboxesSchema<$Item>
  'code': CodeSchema<$Item>
  'color': ColorSchema<$Item>
  'component': ComponentSchema<$Item>
  'creditcard': InputSchema<$Item>
  'date': DateSchema<$Item>
  'datetime': DateSchema<$Item>
  'domain': InputSchema<$Item>
  'email': InputSchema<$Item>
  'hostname': InputSchema<$Item>
  'integer': NumberSchema<$Item>
  'list': ListSchema<$Item, $Parent>
  'markup': MarkupSchema<$Item>
  'multiselect': MultiselectSchema<$Item>
  'number': NumberSchema<$Item>
  'object': ObjectSchema<$Item, $Parent>
  'password': InputSchema<$Item>
  'progress': ProgressSchema<$Item>
  'radio': RadioSchema<$Item>
  'select': SelectSchema<$Item>
  'slider': SliderSchema<$Item>
  'spacer': SpacerSchema<$Item>
  'submit': ButtonSchema<$Item>
  'switch': SwitchSchema<$Item>
  'tel': InputSchema<$Item>
  'text': InputSchema<$Item>
  'textarea': TextareaSchema<$Item>
  'time': DateSchema<$Item>
  'tree-list': TreeListSchema<$Item, $Parent>
  'tree-object': TreeObjectSchema<$Item, $Parent>
  'upload': UploadSchema<$Item>
  'url': InputSchema<$Item>
  'value': ValueSchema<$Item>
  'label': LabelSchema<$Item>
  'section': SectionSchema<$Item>
  'panel': PanelSchema<$Item>
  'unknown': never
}

/**
 * The schemas of all field types, by their `type`. Apps add the types that they
 * define with `defineType()`, or with functions in `api.defaults` that turn
 * them into other types:
 *
 * @example
 * ```ts
 * import type { FieldSchemaBase } from '@ditojs/admin'
 *
 * declare module '@ditojs/admin' {
 *   interface SchemaByType<$Item, $Parent> {
 *     rating: FieldSchemaBase<$Item> & { type: 'rating'; maximum?: number }
 *   }
 * }
 * ```
 */
export interface SchemaByType<$Item = any, $Parent = any>
  extends BuiltInSchemaByType<$Item, $Parent> {}

/** Buttons, and fields of the types that apps add to `SchemaByType`. */
export type Buttons<$Item> = Record<
  string,
  | SetOptional<ButtonSchema<$Item>, 'type'>
  | SchemaByType<$Item, $Item>[Exclude<
      keyof SchemaByType,
      keyof BuiltInSchemaByType
    >]
>

export type OrRecordOf<T> = T | Record<string, T>

export type OrPromiseOf<T> = T | Promise<T>

export type OrFunctionReturning<T> = (() => T) | T

export type OrArrayOf<T> = T | T[]

export type Resolvable<T> = OrFunctionReturning<OrPromiseOf<OrRecordOf<T>>>
