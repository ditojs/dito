// Type definitions for Dito.js admin
// Project: <https://github.com/ditojs/dito/>

import {
  DefineComponent,
  DefineSetupFnComponent,
  MaybeRefOrGetter,
  SlotsType
} from 'vue'
import type {
  AdminContext,
  ApiConfig,
  CheckboxesSchema,
  CodeSchema,
  ColorSchema,
  DateSchema,
  Fields,
  FormSchema,
  GlobalConfig,
  InputSchema,
  ListSchema,
  MarkupSchema,
  MultiselectSchema,
  NumberSchema,
  ObjectSchema,
  OrArrayOf,
  OrFunctionReturning,
  OrPromiseOf,
  RadioSchema,
  ResolvableForm,
  Resource,
  SchemaAffix,
  SchemaContext,
  SchemaLabel,
  SelectSchema,
  SliderSchema,
  SwitchSchema,
  TextOrHtml,
  TextareaSchema,
  TreeListSchema,
  TypeDescriptor,
  UploadSchema,
  View
} from '#schema'

export type * from '#schema'

declare global {
  const dito: GlobalConfig
  interface Window {
    dito: GlobalConfig
  }
}

export default DitoAdmin

export class DitoAdmin<
  $Views extends Record<string, OrPromiseOf<View>> = Record<
    string,
    OrPromiseOf<View>
  >
> {
  /** The DOM element the admin is mounted to, also when given a selector. */
  el: Element
  /** The resolved API configuration. */
  api: ApiConfig
  /** The context of the admin. */
  context: AdminContext
  /** The Vue application instance. */
  app: import('vue').App
  /** The constructor options other than `dito`, `api` and `views`. */
  options: AdminOptions

  constructor(
    element: Element | string,
    options?: AdminOptions & {
      /**
       * The base, api, settings and authentication passed from
       * `AdminController`.
       *
       * @defaultValue `globalThis.dito`
       */
      dito?: GlobalConfig
      api?: ApiConfig
      /**
       * The views keyed by name, or an array of views with names, e.g. of
       * dynamic imports of modules that export one view by name.
       *
       * @defaultValue `{}`
       */
      views?: OrFunctionReturning<
        OrPromiseOf<
          | $Views
          | OrFunctionReturning<OrPromiseOf<View | Record<string, View>>>[]
        >
      >
    }
  )
}

interface AdminOptions {
  login?: {
    /**
     * Fields added to the login dialog after `username` and `password`. Their
     * values are sent with the credentials.
     */
    additionalFields?: Fields
    redirectAfterLogin?: string
  }
  /**
   * Controls the loading spinner displayed in the
   * admin header. Set to `null` to disable it.
   */
  spinner?: {
    size?: string
    color?: string
  } | null
  account?: {
    /**
     * The form of the account settings, which edit the logged-in user through
     * `api.users.self` in a view that the account menu opens.
     */
    settings?: ResolvableForm
  }
}

/**
 * Defines a type of fields, registered under its `type`. Its
 * component receives the props of {@link CustomComponentProps} and emits the
 * events of {@link CustomComponentEmits}, like the components of
 * `type: 'component'`.
 */
export function defineType(descriptor: TypeDescriptor): TypeDescriptor

/**
 * Places the field `name` of the `fields` of a layout section, see
 * {@link SectionSchema.component}, as the section's pane would render it. The
 * default slot is passed on to the custom component of `type: 'component'`.
 */
export const DitoSchemaField: DefineComponent<{
  /** The key of the field in the section's `fields`. */
  name: string
}>

/**
 * Places the fields `names` of the `fields` of a layout section, see
 * {@link SectionSchema.component}, in rows as the section's pane would render
 * them, all of them without `names`.
 */
export const DitoPane: DefineComponent<{
  /** The keys of the fields in the section's `fields`. */
  names?: string[]
}>

/**
 * Returns the context of the form or page, or of the list item, that the
 * calling component is in.
 */
export function useDitoContext<$Item = any>(): SchemaContext<$Item>

/**
 * Sets up a form in the calling component, with the options of
 * {@link FormSchema}, which {@link DitoSchemaForm} renders. It loads the item
 * of `id` from `resource` and saves it, or creates one when `id` is `null`.
 * Returns the context of the form, e.g. for `isDirty` or `submit()`. In routes,
 * leaving the route asks to discard unsaved changes.
 */
export function useDitoForm<$Item = any>(
  options: Omit<FormSchema<$Item>, 'type'> & {
    /**
     * The resource of the item. Forms without one only validate their data
     * when they're submitted, without a request.
     */
    resource?: Resource
    /**
     * The id of the item to load and save, or `null` to create one.
     *
     * @defaultValue `null`
     */
    id?: MaybeRefOrGetter<string | number | null>
  }
): SchemaContext<$Item>

/**
 * Renders the form of {@link useDitoForm} of the component that it's in, with
 * its buttons. Its default slot lays out the form's fields, placing them with
 * {@link DitoSchemaField} and {@link DitoPane}.
 */
export const DitoSchemaForm: DefineComponent<{}>

/**
 * The props of widgets, which only display their property: Its data keywords,
 * e.g. `required`, limits, `default` and `if`, are not props.
 */
type WidgetProps<$Props = {}> = $Props & {
  /**
   * The key of the property in the `properties` of the form, or of the object
   * of the section, object or list item that the widget is in. Widgets
   * without `name` edit the items of lists of values, and elsewhere
   * {@link DitoCustomField} displays its content without a value.
   */
  name?: string
  /** The label, or `false` to show none. */
  label?: SchemaLabel | false
  /** The width as a fraction, e.g. `'1/2'`, a percentage or a CSS width. */
  width?: string | number
  /** The vertical position in its line, as for fields. */
  align?: 'top' | 'center' | 'bottom'
  /** Forces a line break before, after, or on both sides of the widget. */
  break?: 'before' | 'after' | 'both'
  /** CSS classes added to the widget's container. */
  class?: string | Record<string, boolean>
  info?: TextOrHtml
  placeholder?: string
  prefix?: OrArrayOf<SchemaAffix>
  suffix?: OrArrayOf<SchemaAffix>
  clearable?: boolean
  readonly?: boolean
  disabled?: boolean
  autofocus?: boolean
  /** Called when the user changed the value, with the context of the field. */
  onChange?: (context: SchemaContext) => void
} & {
  [K in Exclude<WidgetDataKeyword, keyof $Props>]?: never
}

type WidgetDataKeyword =
  | 'type'
  | 'required'
  | 'nullable'
  | 'default'
  | 'if'
  | 'exclude'
  | 'computed'
  | 'format'
  | 'enum'
  | 'minimum'
  | 'maximum'
  | 'range'
  | 'decimals'
  | 'minLength'
  | 'maxLength'
  | 'pattern'
  | 'minItems'
  | 'maxItems'
  | 'trim'
  | 'validate'
  | 'relate'
  | 'computeValue'
  | 'serializeValue'
  | 'deserializeValue'

/**
 * Edits the string property `name` in the layout of {@link DitoSchemaForm},
 * with the input of the text type `type`, `'text'` by default.
 */
export const DitoTextField: DefineComponent<
  WidgetProps<{ type?: Exclude<InputSchema['type'], 'tel'> }>
>

/** Edits the string property `name` in a text area. */
export const DitoTextareaField: DefineComponent<
  WidgetProps<Pick<TextareaSchema, 'lines' | 'resizable'>>
>

/** Edits the string property `name` as code. */
export const DitoCodeField: DefineComponent<
  WidgetProps<
    Pick<CodeSchema, 'language' | 'indentSize' | 'lines' | 'resizable'>
  >
>

/** Edits the string property `name` as rich text, stored as HTML. */
export const DitoMarkupField: DefineComponent<
  WidgetProps<
    Pick<
      MarkupSchema,
      | 'lines'
      | 'resizable'
      | 'whitespace'
      | 'enableRules'
      | 'hardBreak'
      | 'marks'
      | 'nodes'
      | 'tools'
    >
  >
>

/** Edits the number or integer property `name`, within its limits. */
export const DitoNumberField: DefineComponent<
  WidgetProps<Pick<NumberSchema, 'step'>>
>

/** Edits the number property `name` with a slider, within its limits. */
export const DitoSliderField: DefineComponent<
  WidgetProps<Pick<SliderSchema, 'step' | 'input'>>
>

/** Displays the number property `name` as progress, within its limits. */
export const DitoProgressField: DefineComponent<WidgetProps>

/** Edits the boolean property `name` with a switch. */
export const DitoSwitchField: DefineComponent<
  WidgetProps<{
    labels?: SwitchSchema['labels']
  }>
>

/** Edits the boolean property `name` with a checkbox. */
export const DitoCheckboxField: DefineComponent<WidgetProps>

/**
 * Selects the value of the property `name` among the `options`, or among the
 * values of its `enum`. Properties with `relate` hold the related objects.
 * Array properties aren't supported.
 */
export const DitoSelectField: DefineComponent<
  WidgetProps<Pick<SelectSchema, 'options' | 'editable' | 'view'>>
>

/**
 * Selects the value of the property `name` with radio buttons. Array
 * properties aren't supported.
 */
export const DitoRadioField: DefineComponent<
  WidgetProps<Pick<RadioSchema, 'options' | 'layout' | 'editable' | 'view'>>
>

/** Selects the values of the array property `name` with checkboxes. */
export const DitoCheckboxesField: DefineComponent<
  WidgetProps<
    Pick<CheckboxesSchema, 'options' | 'layout' | 'editable' | 'view'>
  >
>

/**
 * Selects the value of the property `name`, or the values of the array
 * property, in a searchable list, also as tags.
 */
export const DitoMultiselectField: DefineComponent<
  WidgetProps<
    Pick<
      MultiselectSchema,
      | 'options'
      | 'placeholder'
      | 'searchable'
      | 'search'
      | 'stayOpen'
      | 'taggable'
      | 'editable'
      | 'view'
    >
  >
>

/** Edits the date of the property `name` with a date picker. */
export const DitoDateField: DefineComponent<
  WidgetProps<Pick<DateSchema, 'formats'>>
>

/** Edits the time of the property `name` with a time picker. */
export const DitoTimeField: DefineComponent<
  WidgetProps<Pick<DateSchema, 'formats'>>
>

/** Edits the date and time of the property `name`. */
export const DitoDateTimeField: DefineComponent<
  WidgetProps<Pick<DateSchema, 'formats'>>
>

/** Edits the color of the property `name`, in the format of `colorFormat`. */
export const DitoColorField: DefineComponent<
  WidgetProps<
    Pick<ColorSchema, 'colorFormat' | 'alpha' | 'inputs' | 'presets'>
  >
>

/**
 * Uploads the file of the `asset` property `name`, or the files of the array
 * property, to the upload route of the form's resource.
 */
export const DitoUploadField: DefineComponent<
  WidgetProps<
    Pick<
      UploadSchema,
      | 'accept'
      | 'extensions'
      | 'maxSize'
      | 'draggable'
      | 'deletable'
      | 'render'
      | 'thumbnails'
      | 'thumbnailUrl'
      | 'downloadUrl'
    >
  >
>

/**
 * Edits the items of the array property `name`, laid out in its default slot,
 * which receives the context of each item, in which widgets edit the item's
 * properties. Items of several `forms` are laid out by their `type`.
 */
export const DitoListField: DefineSetupFnComponent<
  WidgetProps<
    { name: string } & Pick<
      ListSchema,
      | 'collapsible'
      | 'collapsed'
      | 'creatable'
      | 'deletable'
      | 'draggable'
      | 'itemLabel'
    >
  >,
  {},
  SlotsType<{
    default(context: SchemaContext): any
  }>
>

/**
 * Edits the object property `name`, laid out in its default slot, which
 * receives the context of the object. Objects that are `nullable` can be
 * created and deleted.
 */
export const DitoObjectField: DefineSetupFnComponent<
  WidgetProps<
    { name: string } & Pick<
      ObjectSchema,
      'collapsible' | 'collapsed' | 'creatable' | 'deletable'
    >
  >,
  {},
  SlotsType<{
    default(context: SchemaContext): any
  }>
>

type TreeLevelProps = Pick<
  TreeListSchema,
  'collapsed' | 'deletable' | 'draggable' | 'itemLabel'
>

type TreeLevelSlots = SlotsType<{
  /** The form of the selected item, with the context of the item. */
  form(context: SchemaContext): any
  /** The `DitoTreeLevel` of the next level. */
  default(): any
}>

/**
 * Shows the array property `name` as a tree. The `#form` slot lays out the
 * form of the selected item beside the tree, and a `DitoTreeLevel` in the
 * default slot declares the next level.
 */
export const DitoTreeListField: DefineSetupFnComponent<
  WidgetProps<{ name: string } & TreeLevelProps>,
  {},
  TreeLevelSlots
>

/**
 * Declares the level of the array property `name` of the items of the level
 * around it in a `DitoTreeListField`, with its own props and `#form` slot.
 */
export const DitoTreeLevel: DefineSetupFnComponent<
  { name: string } & TreeLevelProps,
  {},
  TreeLevelSlots
>

/** The field that `DitoCustomField` passes to its slot. */
type CustomFieldSlotField = {
  /** The value, which writes through the form's data. */
  value: any
  /** The errors of the value, or `null`. */
  readonly errors: { message: string }[] | null
  /** The property of the value. */
  readonly property: Record<string, any>
  /**
   * Validates the value like widgets do on blur, e.g. with
   * `@blur="field.validate()"`, and returns whether it's valid.
   */
  validate(): boolean
}

/**
 * Edits the property `name` with the content of its default slot, which
 * receives the field as one reactive object: `v-slot="field"` with
 * `v-model="field.value"`. Destructured, its values are read-only. Without
 * `name`, it edits the items of lists of values, and elsewhere displays its
 * content without a value, with no field for the slot.
 */
export const DitoCustomField: new <
  $Name extends string | undefined = undefined
>(
  ...args: ConstructorParameters<
    DefineSetupFnComponent<WidgetProps<{ name?: $Name }>>
  >
) => InstanceType<
  DefineSetupFnComponent<
    WidgetProps<{ name?: $Name }>,
    {},
    SlotsType<{
      // Without `name`, only the items of lists of values have a field:
      default(
        field: undefined extends $Name
          ? CustomFieldSlotField | undefined
          : CustomFieldSlotField
      ): any
    }>
  >
>

/**
 * Lays out widgets in a section, of the object property `name` if it's
 * `nested`. Collapsed sections show that their widgets have errors, and open
 * to reveal them.
 */
export const DitoSection: DefineComponent<{
  /**
   * The name of the section, or with `nested` the object property whose
   * `properties` the widgets in it edit.
   */
  name: string
  /** Whether the widgets in it edit the object property `name`. */
  nested?: boolean
  label?: SchemaLabel | false
  width?: string | number
  align?: 'top' | 'center' | 'bottom'
  break?: 'before' | 'after' | 'both'
  class?: string | Record<string, boolean>
  info?: TextOrHtml
  collapsible?: boolean
  collapsed?: boolean
}>
