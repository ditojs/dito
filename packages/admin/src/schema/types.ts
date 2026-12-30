import type { Component as VueComponent } from 'vue'
import type { DateFormat, Html, TimeFormat } from '@ditojs/utils'
import type {
  AffixSettings,
  Buttons,
  ClipboardConfig,
  DataSettings,
  Fields,
  FieldSchemaBase,
  NumberSettings,
  OrArrayOf,
  OrPromiseOf,
  Resolvable,
  SchemaOptionsOption,
  SchemaToggle,
  SelectionSettings,
  SourceSettings,
  TextOrHtml,
  TextSettings
} from './field.ts'
import type {
  ErrorEventHandler,
  ItemEventHandler,
  SchemaContext,
  SchemaValue,
  SchemaValueCallback,
  ToggleEventHandler
} from './context.ts'
import type { ApiConfig, Resource } from './api.ts'
import type {
  Details,
  FormSchema,
  ResolvableForm,
  TabSchema
} from './form.ts'
import type { ItemAdapter } from '../utils/schema/types.ts'
import type { Services } from '../utils/services.ts'

export interface ComponentSchema<
  $Item = any
> extends FieldSchemaBase<$Item> {
  type: 'component'
  /**
   * Use a Vue component to render the component. The component is specified
   * like this: import(...). It receives the props of
   * {@link CustomComponentProps}, and emits the events of
   * {@link CustomComponentEmits}.
   */
  component: Resolvable<VueComponent>
}

/**
 * The props of the custom components of `type: 'component'` schemas and of
 * the types of `defineType()`, whose own schema options `$Schema` can
 * declare. Their root element gets the id that the label of the component
 * points to.
 */
export interface CustomComponentProps<
  $Item = any,
  $Value = any,
  $Schema extends {} = FieldSchemaBase<$Item> & {
    type: string
    [key: string]: unknown
  }
> {
  /**
   * The schema of the component, whose values `context.getSchemaValue()`
   * reads.
   */
  schema: $Schema
  /** The context of the component, which follows the changes of its data. */
  context: SchemaContext<$Item>
  /** The value of the component, after `formatValue()`. */
  modelValue: $Value
  /** The id of the element that displays the errors, while there are any. */
  errorsElementId?: string | null
}

/**
 * The events of the custom components of `type: 'component'` schemas, for
 * `defineEmits<CustomComponentEmits>()`.
 */
export interface CustomComponentEmits<$Value = any> {
  /**
   * Changes the value of the component, through `parseValue()`, which emits
   * the schema's `input` event.
   */
  'update:modelValue': [value: $Value]
  /** Ends the change of the value, which emits the schema's `change` event. */
  'change': []
  /** Emit the schema's events, and `blur` validates the value. */
  'focus': []
  'blur': []
}

export interface InputSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    TextSettings<$Item>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type:
    | 'text'
    | 'email'
    | 'url'
    | 'hostname'
    | 'domain'
    | 'tel'
    | 'password'
    | 'creditcard'
}

export interface DateSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'date' | 'datetime' | 'time'
  /**
   * The date and time formats of the display, merged over `api.formats`.
   */
  formats?: SchemaValue<
    $Item,
    {},
    {
      date?: DateFormat
      time?: TimeFormat
    }
  >
}

export interface ButtonSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'button' | 'submit'
  closeForm?: SchemaValue<$Item, {}, boolean>
  /**
   * Gives the button the look of submit buttons, and the focus in dialogs
   * without a submit button, without submitting.
   *
   * @defaultValue `false`
   */
  primary?: SchemaValue<$Item, {}, boolean>
  text?: SchemaValue<$Item, {}, string>
  resource?: Resource
  onClick?: ItemEventHandler<$Item>
  onSuccess?: ItemEventHandler<$Item>
  onError?: ErrorEventHandler<$Item>
}

export interface SwitchSchema<$Item = any> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'switch'
  labels?: {
    /**
     * The displayed label when the switch is checked.
     *
     * @defaultValue `'on'`
     */
    checked?: string
    /**
     * The displayed label when the switch is unchecked.
     *
     * @defaultValue `'off'`
     */
    unchecked?: string
  }
}

export interface NumberSchema<$Item = any>
  extends NumberSettings<$Item>,
    FieldSchemaBase<$Item>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'number' | 'integer'
}

export interface SliderSchema<$Item = any>
  extends NumberSettings<$Item>,
    FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'slider'
  /**
   * Whether to show a number input alongside the slider.
   *
   * @defaultValue `true`
   */
  input?: SchemaValue<$Item, {}, boolean>
}

export interface TextareaSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    TextSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'textarea'
  /**
   * Whether the input element is resizable.
   */
  resizable?: SchemaValue<$Item, {}, boolean>
  /**
   * The amount of visible lines.
   *
   * @defaultValue `4`
   */
  lines?: SchemaValue<$Item, {}, number>
}

export interface CodeSchema<$Item = any> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'code'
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
  /**
   * The code language.
   *
   * @defaultValue `'javascript'`
   */
  language?: SchemaValue<$Item, {}, string>
  /**
   * The indent size.
   *
   * @defaultValue `2`
   */
  indentSize?: SchemaValue<$Item, {}, number>
  /**
   * The amount of visible lines.
   *
   * @defaultValue `3`
   */
  lines?: SchemaValue<$Item, {}, number>
  /**
   * Whether the input element is resizable.
   */
  resizable?: SchemaValue<$Item, {}, boolean>
}

export interface MarkupSchema<$Item = any> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'markup'
  /**
   * Whether to store no value as `null`. `false` stores `''` instead, for
   * properties that aren't `nullable` on the server.
   *
   * @defaultValue `true`
   */
  nullable?: boolean
  /**
   * Whether the input element is resizable.
   */
  resizable?: SchemaValue<$Item, {}, boolean>
  /**
   * @defaultValue `'collapse'`
   */
  whitespace?: SchemaValue<
    $Item,
    {},
    'collapse' | 'preserve' | 'preserve-all'
  >
  /**
   * The amount of visible lines.
   *
   * @defaultValue `10`
   */
  lines?: SchemaValue<$Item, {}, number>

  /**
   * Whether TipTap input and paste rules are enabled. When
   * `true`, both input and paste rules are active. Can also be
   * an object to control input and paste rules independently.
   *
   * @defaultValue `false`
   */
  enableRules?: SchemaValue<
    $Item,
    {},
    | boolean
    | {
        input: boolean
        paste: boolean
      }
  >
  /**
   * Whether Enter creates a hard break instead of a new
   * paragraph.
   */
  hardBreak?: boolean
  marks?: {
    bold?: boolean
    italic?: boolean
    underline?: boolean
    strike?: boolean
    small?: boolean
    code?: boolean
    subscript?: boolean
    superscript?: boolean
    link?: boolean
  }
  nodes?: {
    /** Whether to show a button that turns other blocks into paragraphs. */
    paragraph?: boolean
    blockquote?: boolean
    codeBlock?: boolean
    /**
     * The heading levels to support, or `true` for all levels.
     */
    heading?: boolean | (1 | 2 | 3 | 4 | 5 | 6)[]
    horizontalRule?: boolean
    orderedList?: boolean
    bulletList?: boolean
  }
  tools?: {
    history?: boolean
    footnotes?: boolean
  }
}

export interface LabelSchema<$Item = any> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'label'
}

/**
 * A value that is never edited, from `computeValue()`, `data` or `dataPath`.
 * It's invisible by default, `visible: true` shows it in a read-only input.
 */
export interface ValueSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    DataSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'value'
}

// With `multiple`, the callbacks for each file receive all files as item:
export interface UploadSchema<$Item = any, $FileItem = $Item>
  extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'upload'
  /**
   * Whether multiple files can be uploaded.
   *
   * @defaultValue `false`
   */
  multiple?: SchemaValue<$Item, {}, boolean>
  /**
   * Allowed file extensions for upload.
   * @example 'zip' // Only files with zip extension
   * @example ['jpg', 'jpeg', 'gif', 'png']
   * @example /\.(gif|jpe?g|png)$/i
   */
  extensions?: SchemaValue<$Item, {}, OrArrayOf<RegExp | string>>
  /**
   * One or more unique file type specifiers that describe the type of file
   * that may be selected for upload by the user.
   *
   * @example 'audio/*' // Any type of audio file
   * @example ['image/png', 'image/gif', 'image/jpeg']
   * @see {@link https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/file#Unique_file_type_specifiers }
   */
  accept?: SchemaValue<$Item, {}, OrArrayOf<string>>
  /**
   * The maximum size of the file expressed as number of bytes or as a string
   * like `'200kB'`, `'1MB'`, `'3.2GB'`, etc., using base 10 (1 kB = 1000
   * bytes). IEC units like `'1MiB'` use base 2 (1 KiB = 1024 bytes).
   */
  maxSize?: SchemaValue<$Item, {}, string | number>
  /**
   * Whether uploaded files can be reordered by dragging.
   *
   * @defaultValue `false`
   */
  draggable?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether files can be deleted.
   */
  deletable?: SchemaValue<$Item, {}, boolean>
  /**
   * Custom render function for file display, returning text, a number, or
   * HTML created with the `html` template of `@ditojs/utils`.
   */
  render?: SchemaValueCallback<
    $FileItem,
    {},
    TextOrHtml | number | null | undefined
  >
  /**
   * Whether to display thumbnails for uploaded files, or their size: `true`
   * displays them in `'medium'`.
   *
   * @defaultValue `true` with a `thumbnailUrl`, `false` otherwise
   */
  thumbnails?: SchemaValue<
    $Item,
    {},
    boolean | 'small' | 'medium' | 'large'
  >
  /**
   * URL or function returning URL for file thumbnails.
   */
  thumbnailUrl?: SchemaValue<$FileItem, {}, string | null | undefined>
  /**
   * URL or function returning URL for file downloads.
   */
  downloadUrl?: SchemaValue<$FileItem, {}, string>
  /**
   * Enables copy/paste for the field's files, between all upload fields. The
   * data is `{ files }`.
   */
  clipboard?: ClipboardConfig
}

export interface MultiselectSchema<$Item = any, $Option = any>
  extends Omit<FieldSchemaBase<$Item>, 'placeholder'>,
    SelectionSettings<$Item, $Option>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'multiselect'
  /**
   * Specifies a short hint intended to aid the user with data entry when the
   * input has no value. Set to `false` to disable the placeholder, or `true`
   * to generate one based on `searchable` and `taggable`.
   */
  placeholder?: SchemaValue<$Item, {}, string | boolean>
  /**
   * Whether more than one option can be selected.
   *
   * @defaultValue `false`
   */
  multiple?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether to enable a search input field in the dropdown
   * for filtering options.
   *
   * @defaultValue `true` with `search`, otherwise `false`
   */
  searchable?: SchemaValue<$Item, {}, boolean>
  /**
   * Searches the options for the `searchTerm` of the search input, e.g.
   * through the API, instead of filtering them by their labels. Turns on
   * `searchable`.
   */
  search?:
    | SchemaValueCallback<
        $Item,
        { readonly searchTerm: string },
        OrPromiseOf<SchemaOptionsOption<$Option>[]>
      >
    | {
        /**
         * Filters options based on the `searchTerm`
         * available in the context. Returns matching
         * options, optionally as a promise.
         */
        filter: SchemaValueCallback<
          $Item,
          { readonly searchTerm: string },
          OrPromiseOf<SchemaOptionsOption<$Option>[]>
        >
        /**
         * Debounce config for the filter. Delays
         * invocation until input pauses.
         */
        debounce?:
          | number
          | {
              delay: number
              immediate?: boolean
            }
      }
  /**
   * Whether the dropdown stays open after selecting an option,
   * useful for making multiple selections without repeated
   * opening.
   *
   * @defaultValue `false`
   */
  stayOpen?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether users can create new options by typing and
   * pressing Enter, adding custom tags not in the options
   * list. An object converts the typed text, received as
   * `value` in the context, into the new option's label and
   * value.
   *
   * @defaultValue `false`
   */
  taggable?: SchemaValue<
    $Item,
    {},
    | boolean
    | {
        label?: SchemaValueCallback<$Item, { value: string }>
        value?: SchemaValueCallback<$Item, { value: string }>
      }
  >
}

export interface SelectSchema<$Item = any, $Option = any>
  extends FieldSchemaBase<$Item>,
    SelectionSettings<$Item, $Option>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'select'
}

export interface RadioSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    SelectionSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'radio'
  /**
   * @defaultValue `'vertical'`
   */
  layout?: 'horizontal' | 'vertical'
}

type SectionContent<$Data, $Item = $Data> = {
  /**
   * The section's fields, or a callback that creates them
   * from the data, e.g. fields that depend on a selected
   * template. The callback runs again when the data that it
   * reads changes, and receives the context of the section,
   * so that `item` is the item that contains it, also for
   * nested sections.
   */
  fields?:
    | Fields<$Data>
    | SchemaValueCallback<$Item, {}, Fields<$Data>>
  /**
   * A form schema for the section's content. Use this
   * instead of `fields` to get form-level options
   * like `label` and `tabs`.
   */
  form?: ResolvableForm<$Data>
  /**
   * Display several schemas in different tabs
   * within the section.
   */
  tabs?: Record<string, TabSchema<$Data>>
}

/**
 * A visual grouping of fields within a form.
 *
 * By default, the section's fields read and write the values
 * of the parent item directly. When `nested` is `true`, the
 * section's fields are stored under their own key on the
 * parent item instead (e.g. `item.address`).
 *
 * For non-nested sections, declare the key as `never` in
 * your item type. For nested sections, declare it as the
 * object type of the nested data (see {@link Fields}).
 *
 * @template $Item The parent item type, used for callbacks
 *   like `label` and `collapsible`.
 * @template $Nested The type of the section's own data.
 *   For nested sections this is the value type at the
 *   section's key (e.g. `Address`). For non-nested sections
 *   this defaults to `$Item`.
 *
 * @example Non-nested section (fields stored on parent item)
 * ```ts
 * type Item = {
 *   title: string
 *   details: never // UI-only key
 * }
 *
 * const fields: Fields<Item> = {
 *   details: {
 *     type: 'section',
 *     fields: {
 *       title: { type: 'text' }
 *     }
 *   }
 * }
 * ```
 *
 * @example Nested section (fields stored at `item.address`)
 * ```ts
 * type Address = { street: string; city: string }
 *
 * type Item = {
 *   title: string
 *   address: Address // data key for nested section
 * }
 *
 * const fields: Fields<Item> = {
 *   address: {
 *     type: 'section',
 *     nested: true,
 *     fields: {
 *       street: { type: 'text' },
 *       city: { type: 'text' }
 *     }
 *   }
 * }
 * ```
 */
export type SectionSchema<
  $Item = any,
  $Nested = $Item
> = FieldSchemaBase<$Item> &
  SchemaToggle<$Item> & {
    /**
     * The type of the field.
     */
    type: 'section'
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
     * Called after the data of a list or object with its own `resource` inside
     * the section has been fetched from the API, like
     * {@link RouteSchemaBase.onLoad}.
     */
    onLoad?: ItemEventHandler<$Item>
    /**
     * Called when a button inside is clicked, as clicks bubble to the schemas
     * above the button.
     */
    onClick?: ItemEventHandler<$Item>
    /**
     * Multiple form schemas keyed by item type, for
     * sections with polymorphic content.
     */
    forms?: {
      [key: string]: ResolvableForm
    }
    /**
     * Renders the section with reduced spacing.
     *
     * @defaultValue `false`
     */
    compact?: boolean
    /**
     * A Vue component that lays out the section's fields instead of its
     * pane, placing them with {@link DitoSchemaField} and {@link DitoPane}. It
     * receives the `schema` and `context` of the section, and the section's
     * label shows above it. Not supported together with `tabs`, `collapsible`
     * and `clipboard`.
     */
    component?: Resolvable<VueComponent>
    /**
     * Enables copy/paste for the section's data.
     */
    clipboard?: ClipboardConfig
    /**
     * Whether the section can be collapsed.
     */
    collapsible?: SchemaValue<$Item, {}, boolean>
    /** Whether the section is collapsed. */
    collapsed?: SchemaValue<$Item, {}, boolean>
  } & (
    | ({
        /**
         * Whether the data is stored under its own key
         * on the parent item. When `true`, an "address"
         * section stores data at `item.address`. When
         * `false` or omitted, the section's fields are
         * stored directly on the parent item.
         *
         * @defaultValue `false`
         */
        nested?: false
      } & SectionContent<$Item>)
    | ({
        /**
         * Whether the data is stored under its own key
         * on the parent item. When `true`, an "address"
         * section stores data at `item.address`. When
         * `false` or omitted, the section's fields are
         * stored directly on the parent item.
         *
         * @defaultValue `false`
         */
        nested: true
      } & SectionContent<$Nested, $Item>)
  )

export interface CheckboxSchema<
  $Item = any
> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'checkbox'
  /**
   * Whether to store no value as `null`, the state of not being answered yet.
   * With `false`, unanswered checkboxes store `false`, for properties that
   * aren't `nullable` on the server.
   *
   * @defaultValue `true`
   */
  nullable?: boolean
}

export interface CheckboxesSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    SelectionSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'checkboxes'
  /**
   * Whether multiple values can be selected.
   *
   * @defaultValue `true`
   */
  multiple?: SchemaValue<$Item, {}, boolean>
  /**
   * @defaultValue `'vertical'`
   */
  layout?: 'horizontal' | 'vertical'
}

export type ColorFormat =
  | 'rgb'
  | 'prgb'
  | 'hex'
  | 'hex6'
  | 'hex3'
  | 'hex4'
  | 'hex8'
  | 'hsl'
  | 'hsv'

export interface ColorSchema<$Item = any>
  extends FieldSchemaBase<$Item>,
    AffixSettings<$Item> {
  /**
   * The type of the field.
   */
  type: 'color'
  /**
   * The color format.
   *
   * @defaultValue `'hex'`
   */
  colorFormat?: SchemaValue<$Item, {}, ColorFormat>
  /**
   * Whether to show the alpha slider in the color picker, to edit the
   * color's alpha component.
   *
   * @defaultValue `false`
   */
  alpha?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether to show inputs for the RGB values, and the alpha value with
   * `alpha`, in the color picker.
   *
   * @defaultValue `true`
   */
  inputs?: SchemaValue<$Item, {}, boolean>
  /**
   * Color presets as an array of color values as strings in any css
   * compatible format.
   * @see {@link https://developer.mozilla.org/en-US/docs/Web/CSS/color_value}
   */
  presets?: SchemaValue<$Item, {}, string[]>
}

export interface ListSchema<$Item = { [key: string]: any }, $Parent = any>
  extends Omit<SourceSettings<$Item, $Parent>, 'collapsible'>,
    FieldSchemaBase<$Parent> {
  /**
   * The type of the field.
   */
  type: 'list'
  /**
   * Whether the inlined forms are collapsible. `'all'` also adds a double
   * chevron before the label that expands or collapses all loaded items at
   * once.
   * @defaultValue `false`
   */
  collapsible?: SchemaValue<$Parent, {}, boolean | 'all'>

  /**
   * The text of the row shown when the list has no items, e.g.
   * `'No passkeys yet.'`. Without it, empty lists show no row.
   */
  empty?: SchemaValue<$Parent, {}, string>

  /**
   * Filter definitions that render a filter panel above the
   * list, allowing users to filter displayed items. Each
   * filter can be a text filter with operators, a date-range
   * filter, or a custom filter with fields.
   */
  filters?: {
    /**
     * Whether the filters panel header sticks to
     * the top of the scroll container.
     */
    sticky?: boolean
    [k: string]:
      | ((
          | {
              filter: 'text'
              /**
               * The operators to choose from, `true` for all of them.
               * Without them, the filter matches with `'contains'`.
               */
              operators?:
                | true
                | ('contains' | 'equals' | 'starts-with' | 'ends-with')[]
            }
          | {
              filter: 'date-range'
            }
          | {
              fields: Fields
            }
        ) & {
          /**
           * The label of the filter, which takes what the labels of fields
           * take.
           *
           * @defaultValue The labelized name.
           */
          label?: FieldSchemaBase<any>['label']
          /** The width of the filter in the filters panel. */
          width?: FieldSchemaBase<any>['width']
        })
      | boolean
      | undefined
  }
}

export interface ObjectSchema<$Item = { [key: string]: any }, $Parent = any>
  extends Omit<SourceSettings<$Item, $Parent>, 'buttons'>,
    FieldSchemaBase<$Parent> {
  /**
   * The type of the field.
   */
  type: 'object'
  /** Buttons for the object, which receive it as their item. */
  buttons?: Buttons<$Item>
}

// Tree items are always collapsible, and collapsed by default:
interface TreeSchema<
  $Item,
  $Parent,
  $Type extends 'tree-list' | 'tree-object'
>
  extends Omit<
    SourceSettings<$Item, $Parent>,
    'collapsible' | 'collapsed' | 'editable' | 'deletable'
  >,
    FieldSchemaBase<$Parent> {
  /**
   * The type of the field.
   */
  type: $Type
  /**
   * Whether to add an edit button to the item, evaluated for each item.
   *
   * @defaultValue `false`
   */
  editable?: SchemaValue<$Item, {}, boolean>
  /**
   * Whether to add a delete button to the item, evaluated for each item.
   *
   * @defaultValue `false`
   */
  deletable?: SchemaValue<$Item, {}, boolean>
  /**
   * Nested tree schema describing the recursive
   * children of each node. The `name` property
   * identifies which data property holds the
   * children array.
   */
  children?: TreeChildren<$Item>
  /**
   * The values shown for tree nodes, as `label: value` rows under the item,
   * opened with its toggle.
   */
  details?: Details<$Item>
  /**
   * Whether the items are collapsed initially, hiding their children.
   *
   * @defaultValue `true`
   */
  collapsed?: SchemaValue<$Item, {}, boolean>
  /**
   * Called when a tree item is collapsed or expanded. The
   * `collapsed` property on the context indicates the new
   * state.
   */
  onToggle?: ToggleEventHandler<$Item>
}

// The children of tree items, with the items of the array that `name` picks:
type TreeChildren<$Item> = 0 extends 1 & $Item
  ? Omit<TreeListSchema, 'type'> & { name: string }
  : {
      [K in Extract<keyof $Item, string>]-?: NonNullable<
        $Item[K]
      > extends (infer E)[]
        ? Omit<TreeListSchema<E, $Item>, 'type'> & { name: K }
        : never
    }[Extract<keyof $Item, string>]

export type TreeListSchema<$Item = any, $Parent = any> = TreeSchema<
  $Item,
  $Parent,
  'tree-list'
>

export type TreeObjectSchema<$Item = any, $Parent = any> = TreeSchema<
  $Item,
  $Parent,
  'tree-object'
>

export type PanelSchema<$Item = any> = Omit<
  FieldSchemaBase<$Item>,
  'disabled'
> & {
  /**
   * The type of the field.
   */
  type: 'panel'
  /**
   * Whether the panel's data is stored under its own key on the item, like
   * the data of nested sections. Panels with their own `data` can't be nested.
   *
   * @defaultValue `false`
   */
  nested?: boolean
  /**
   * Whether the panel is disabled, instead of the disabled state of the
   * schema around it.
   */
  disabled?: boolean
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
   * Called after the data of a list or object with its own `resource` inside
   * the panel has been fetched from the API, like
   * {@link RouteSchemaBase.onLoad}.
   */
  onLoad?: ItemEventHandler<$Item>
  /**
   * The panel's own data, e.g. of filters, instead of
   * the data of its form or view. Its edits don't make
   * the form or view dirty. It's the `item` of the
   * contexts inside the panel, and `rootItem` stays the
   * root data of the page, while `data()`, `if`,
   * `visible`, `label` and `sticky` receive the context of
   * the data around the panel.
   */
  data?: SchemaValue<$Item, {}, Record<string, any>>
  /**
   * The fields within the panel.
   */
  fields?: Fields<$Item>
  /** Buttons rendered at the bottom of the panel. */
  buttons?: Buttons<$Item>
  /**
   * Buttons rendered in the panel header, next to the
   * title. Displayed at a smaller size.
   */
  panelButtons?: Buttons<$Item>
  /**
   * Whether the panel header sticks to the top of the
   * scroll container.
   *
   * @defaultValue `false`
   */
  sticky?: SchemaValue<$Item, {}, boolean>
}

export interface SpacerSchema<$Item = any> extends FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'spacer'
}

export interface ProgressSchema<$Item = any>
  extends NumberSettings<$Item>,
    FieldSchemaBase<$Item> {
  /**
   * The type of the field.
   */
  type: 'progress'
}

// The hooks of type descriptors receive the contexts of their fields:
type TypeDescriptorContext = Omit<SchemaContext, 'schema'> & {
  schema: Record<string, any>
}

/**
 * Describes a type of fields: the component that renders it, and
 * how the admin handles its schemas and values, also when they aren't
 * rendered. Its flags are statements about the type, and the defaults of
 * schema settings start with `default`.
 */
export interface TypeDescriptor {
  /** The type, or the types that share the descriptor. */
  readonly type: string | string[]
  readonly component: VueComponent
  /** Replace the built-in type of the same name. */
  readonly override?: boolean
  /**
   * The default of `default`, `null` if not set. Functions are called with
   * the context of the field and return the default.
   */
  readonly defaultValue?: any
  /** The default of `nested`, `true` if not set. */
  readonly defaultNested?: boolean
  /** The default of `visible`, `true` if not set. */
  readonly defaultVisible?: boolean
  /** The default of `multiple`. */
  readonly defaultMultiple?: boolean
  /** The default of `width`. */
  readonly defaultWidth?: string | number
  /** The default of `exclude`. */
  readonly defaultExclude?:
    boolean | ((context: TypeDescriptorContext) => boolean)
  /** Don't give values that are missing their defaults, e.g. passwords. */
  readonly ignoresMissingValue?:
    boolean | ((context: TypeDescriptorContext) => boolean)
  /** The value resolves from `schema.data` or `schema.dataPath`. */
  readonly resolvesValue?: boolean
  /** Generate a label from the name for fields without `label`. */
  readonly generatesLabel?: boolean
  /**
   * The container shows the label, `true` if not set. Types that display the
   * label themselves return `false`.
   */
  readonly hasLabel?: boolean | ((context: TypeDescriptorContext) => boolean)
  /** Omit the spacing around the field. */
  readonly omitsSpacing?: boolean
  /** The component renders as the label of its container, if it has one. */
  readonly rendersLabel?: boolean
  /**
   * Fields without a label align below the labels of the other fields in
   * their row, `true` if not set. Boxes like lists show at the top.
   */
  readonly alignsBelowLabels?: boolean
  /**
   * Forms and sources count the buttons of the type like `submit` buttons, for
   * their dirty state and whether they can save. Submitting the data is up to
   * the component of the type, like the button component of `submit`.
   */
  readonly submitsData?: boolean
  /**
   * The forms of the items render inside the form or view of their source,
   * instead of in their own routes.
   */
  readonly hasEmbeddedForms?: boolean
  /**
   * The data schema of the options that the data model loads, e.g.
   * `schema => schema.options`. Only types with it load options.
   */
  getOptionsDataSchema?(schema: Record<string, any>): any
  /**
   * The text that cells without `render()` and item labels show for the
   * edited value, e.g. formatted dates. Without it, they show the value.
   */
  getDisplayValue?(context: TypeDescriptorContext): string
  /** The validations of the value, with the schema in `context.schema`. */
  getValidations?(context: TypeDescriptorContext): Record<string, any>
  /**
   * The data type of the values, in the format of the server's `properties`,
   * e.g. `{ type: 'number' }`, or `null` for types without a value. It
   * decides their empty value and whether a loaded `null` counts as missing.
   */
  getProperty?(
    schema: Record<string, any>,
    context: TypeDescriptorContext
  ): Record<string, any> | null
  /** Sets up the schema, e.g. resolves the schemas that it contains. */
  setupSchema?(options: {
    schema: Record<string, any>
    api: ApiConfig
    name: string
  }): Promise<any> | void
  /** Converts the stored value to the edited value, before the schema. */
  deserializeValue?(context: TypeDescriptorContext): any
  /** Converts the edited value for storage, before the schema. */
  serializeValue?(context: TypeDescriptorContext): any

  // The members that only dito's own types use, left out of the published
  // declarations:

  // Only multiselects read `search` from their schema:
  /** @internal */
  readonly hasSearch?: boolean
  // Inputs show the info of fields without a label in their suffix:
  /** @internal */
  readonly hasInputAffixes?: boolean
  // Lists and objects show their buttons in the row of their label:
  /** @internal */
  readonly hasLabelButtons?: boolean
  // Sources hold their items in a list or an object:
  /** @internal */
  readonly sourceType?: 'list' | 'object'
  // Parse the value that the component edits, before the schema's
  // `parseValue()`:
  /** @internal */
  parseValue?(context: TypeDescriptorContext): any
  // The sources routed next to the forms of the items, e.g. of trees:
  /** @internal */
  getChildSourceSchemas?(schema: Record<string, any>): Record<string, any>[]
  /** @internal */
  getItemAdapter?(schema: Record<string, any>): ItemAdapter | null
  /** @internal */
  getPanelSchema?(
    api: ApiConfig,
    schema: Record<string, any>,
    dataPath: string,
    // The services of the component, e.g. for the panel of a list's filters:
    services: Services | null
  ): Record<string, any> | null | undefined
}
