/* eslint-disable vue/one-component-per-file */

import {
  computed,
  defineComponent,
  h,
  inject,
  markRaw,
  onMounted,
  onUnmounted,
  provide,
  reactive,
  ref,
  shallowReactive,
  shallowRef,
  toRefs,
  type ComponentObjectPropsOptions,
  type DefineSetupFnComponent,
  type PropType,
  type Slots,
  type SlotsType
} from 'vue'
import { equals } from '@ditojs/utils'
import DitoContainer from './DitoContainer.vue'
import { useServices } from '../composables/useSchemaContext.ts'
import {
  useWidget,
  widgetProps,
  type WidgetEmits,
  type WidgetProps
} from '../composables/useWidget.ts'
import { getArrayItemForm } from '../utils/schema/properties.ts'
import { treeLevelsKey, type TreeLevel } from '../utils/keys.ts'
import type { Context } from '../utils/schema/types.ts'
import type { Schema } from '../utils/types.ts'
import type {
  CheckboxesSchema,
  CodeSchema,
  ColorSchema,
  DateSchema,
  InputSchema,
  ListSchema,
  MarkupSchema,
  MultiselectSchema,
  NumberSchema,
  ObjectSchema,
  RadioSchema,
  SchemaContext,
  SelectSchema,
  SliderSchema,
  SwitchSchema,
  TextareaSchema,
  TreeListSchema,
  UploadSchema
} from '../schema/index.ts'

interface WidgetDefinition {
  props?: ComponentObjectPropsOptions
  hasContent?: boolean
  // Only widgets with content render without a property:
  getSchema(property: Schema | null, slots: Slots): Schema
}

interface SourceWidgetDefinition {
  props?: ComponentObjectPropsOptions
  getSchema(property: Schema): Schema
}

// Cleared strings are empty, unless they're `nullable`:
const getTextSchema = (type: string, { maxLength, nullable }: Schema) => ({
  type,
  maxLength,
  nullable: nullable ?? false
})

const getNumberSchema = (
  type: string,
  { minimum, maximum, range }: Schema
) => ({
  type,
  minimum,
  maximum,
  range
})

// Static options come from the `enum` of the value, or of its items:
const getOptionsSchema = (type: string, property: Schema) => {
  const multiple = property.type === 'array'
  return {
    type,
    multiple,
    options: multiple ? property.items.enum : property.enum,
    relate: property.relate
  }
}

// Selects and radio buttons hold one value, unlike checkboxes and multiselects:
const getSingleOptionsSchema = (type: string, property: Schema) => {
  if (property.type === 'array') {
    throw new Error(
      `Unsupported array property in '${type}' widgets, use ` +
      '`DitoCheckboxesField` or `DitoMultiselectField`.'
    )
  }
  return getOptionsSchema(type, property)
}

const numberProps = {
  step: { type: [Number, String, Function], default: undefined }
}

const optionsProps = {
  options: { type: [Array, Object, Function], default: undefined },
  // Options are edited in the forms of their items in `view`:
  editable: { type: [Boolean, Function], default: undefined },
  view: { type: String, default: undefined }
}

const linesProps = {
  lines: { type: [Number, Function], default: undefined },
  resizable: { type: [Boolean, Function], default: undefined }
}

const layoutProps = {
  layout: { type: String, default: undefined }
}

/**
 * Edits the string property `name` in the layout of {@link DitoSchemaForm},
 * with the input of the text type `type`, `'text'` by default. The property's
 * `format` only validates the value.
 */
export const DitoTextField = defineWidget<{
  type?: Exclude<InputSchema['type'], 'tel'>
}>('DitoTextField', {
  props: {
    type: { type: String, default: undefined }
  },
  getSchema: (property: Schema) => getTextSchema('text', property)
})

/** Edits the string property `name` in a text area. */
export const DitoTextareaField = defineWidget<
  Pick<TextareaSchema, 'lines' | 'resizable'>
>('DitoTextareaField', {
  props: linesProps,
  getSchema: (property: Schema) => getTextSchema('textarea', property)
})

/** Edits the string property `name` as code. */
export const DitoCodeField = defineWidget<
  Pick<CodeSchema, 'language' | 'indentSize' | 'lines' | 'resizable'>
>('DitoCodeField', {
  props: {
    ...linesProps,
    language: { type: [String, Function], default: undefined },
    indentSize: { type: [Number, Function], default: undefined }
  },
  getSchema: (property: Schema) => getTextSchema('code', property)
})

/** Edits the string property `name` as rich text, stored as HTML. */
export const DitoMarkupField = defineWidget<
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
>('DitoMarkupField', {
  props: {
    ...linesProps,
    whitespace: { type: [String, Boolean, Function], default: undefined },
    enableRules: { type: [Object, Boolean, Function], default: undefined },
    hardBreak: { type: Boolean, default: undefined },
    marks: { type: Object, default: undefined },
    nodes: { type: Object, default: undefined },
    tools: { type: Object, default: undefined }
  },
  getSchema: (property: Schema) => getTextSchema('markup', property)
})

/** Edits the number or integer property `name`, within its limits. */
export const DitoNumberField = defineWidget<
  Pick<NumberSchema, 'step'>
>('DitoNumberField', {
  props: numberProps,
  getSchema: (property: Schema) =>
    getNumberSchema(
      property.type === 'integer' ? 'integer' : 'number',
      property
    )
})

/** Edits the number property `name` with a slider, within its limits. */
export const DitoSliderField = defineWidget<
  Pick<SliderSchema, 'step' | 'input'>
>('DitoSliderField', {
  props: {
    ...numberProps,
    input: { type: [Boolean, Function], default: undefined }
  },
  getSchema: (property: Schema) => getNumberSchema('slider', property)
})

/** Displays the number property `name` as progress, within its limits. */
export const DitoProgressField = defineWidget('DitoProgressField', {
  getSchema: (property: Schema) => getNumberSchema('progress', property)
})

/** Edits the boolean property `name` with a switch. */
export const DitoSwitchField = defineWidget<{
  labels?: SwitchSchema['labels']
}>('DitoSwitchField', {
  props: {
    labels: { type: Object, default: undefined }
  },
  getSchema: () => ({ type: 'switch' })
})

/**
 * Edits the boolean property `name` with a checkbox, which is `null` without
 * an answer only if the property is `nullable`.
 */
export const DitoCheckboxField = defineWidget('DitoCheckboxField', {
  getSchema: ({ nullable }: Schema) => ({
    type: 'checkbox',
    nullable: !!nullable
  })
})

/**
 * Selects the value of the property `name` among the `options`, or among the
 * values of its `enum`. Properties with `relate` hold the related objects.
 * Array properties aren't supported.
 */
export const DitoSelectField = defineWidget<
  Pick<SelectSchema, 'options' | 'editable' | 'view'>
>('DitoSelectField', {
  props: optionsProps,
  getSchema: (property: Schema) => getSingleOptionsSchema('select', property)
})

/**
 * Selects the value of the property `name` with radio buttons. Array
 * properties aren't supported.
 */
export const DitoRadioField = defineWidget<
  Pick<RadioSchema, 'options' | 'layout' | 'editable' | 'view'>
>('DitoRadioField', {
  props: { ...optionsProps, ...layoutProps },
  getSchema: (property: Schema) => getSingleOptionsSchema('radio', property)
})

/** Selects the values of the array property `name` with checkboxes. */
export const DitoCheckboxesField = defineWidget<
  Pick<CheckboxesSchema, 'options' | 'layout' | 'editable' | 'view'>
>('DitoCheckboxesField', {
  props: { ...optionsProps, ...layoutProps },
  getSchema: (property: Schema) => getOptionsSchema('checkboxes', property)
})

/**
 * Selects the value of the property `name`, or the values of the array
 * property, in a searchable list, also as tags.
 */
export const DitoMultiselectField = defineWidget<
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
>('DitoMultiselectField', {
  props: {
    ...optionsProps,
    // Multiselects without a placeholder show none with `false`:
    placeholder: { type: [String, Boolean, Function], default: undefined },
    searchable: { type: [Boolean, Function], default: undefined },
    search: { type: [Function, Object], default: undefined },
    stayOpen: { type: [Boolean, Function], default: undefined },
    taggable: { type: [Boolean, Object, Function], default: undefined }
  },
  getSchema: (property: Schema) => getOptionsSchema('multiselect', property)
})

// The widget picks the picker, the property only validates the value:
const dateProps = {
  formats: { type: [Object, Function], default: undefined }
}

/** Edits the date of the property `name` with a date picker. */
export const DitoDateField = defineWidget<
  Pick<DateSchema, 'formats'>
>('DitoDateField', {
  props: dateProps,
  getSchema: () => ({ type: 'date' })
})

/** Edits the time of the property `name` with a time picker. */
export const DitoTimeField = defineWidget<
  Pick<DateSchema, 'formats'>
>('DitoTimeField', {
  props: dateProps,
  getSchema: () => ({ type: 'time' })
})

/** Edits the date and time of the property `name`. */
export const DitoDateTimeField = defineWidget<
  Pick<DateSchema, 'formats'>
>('DitoDateTimeField', {
  props: dateProps,
  getSchema: () => ({ type: 'datetime' })
})

/** Edits the color of the property `name`, in the format of `colorFormat`. */
export const DitoColorField = defineWidget<
  Pick<ColorSchema, 'colorFormat' | 'alpha' | 'inputs' | 'presets'>
>('DitoColorField', {
  props: {
    colorFormat: { type: [String, Function], default: undefined },
    alpha: { type: [Boolean, Function], default: undefined },
    inputs: { type: [Boolean, Function], default: undefined },
    presets: { type: [Array, Function], default: undefined }
  },
  getSchema: () => ({ type: 'color' })
})

/**
 * Uploads the file of the `asset` property `name`, or the files of the array
 * property, to the upload route of the form's resource.
 */
export const DitoUploadField = defineWidget<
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
>('DitoUploadField', {
  props: {
    accept: { type: [String, Array, Function], default: undefined },
    extensions: {
      type: [String, RegExp, Array, Function],
      default: undefined
    },
    maxSize: { type: [String, Number, Function], default: undefined },
    draggable: { type: [Boolean, Function], default: undefined },
    deletable: { type: [Boolean, Function], default: undefined },
    render: { type: Function, default: undefined },
    thumbnails: { type: [Boolean, String, Function], default: undefined },
    thumbnailUrl: { type: [String, Function], default: undefined },
    downloadUrl: { type: [String, Function], default: undefined }
  },
  getSchema: ({ type }: Schema) => ({
    type: 'upload',
    multiple: type === 'array'
  })
})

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

// Custom fields are generic over their `name`: Without it, only the items of
// lists of values have a field:
type CustomFieldComponent = new <
  $Name extends string | undefined = undefined
>(
  ...args: ConstructorParameters<
    DefineSetupFnComponent<WidgetProps<{ name?: $Name }>, WidgetEmits>
  >
) => InstanceType<
  DefineSetupFnComponent<
    WidgetProps<{ name?: $Name }>,
    WidgetEmits,
    SlotsType<{
      default(
        field: undefined extends $Name
          ? CustomFieldSlotField | undefined
          : CustomFieldSlotField
      ): any
    }>
  >
>

/**
 * Edits the property `name` with the content of its default slot, which
 * receives the field as one reactive object: `v-slot="field"` with
 * `v-model="field.value"`. Destructured, its values are read-only. Without
 * `name`, it edits the items of lists of values, and elsewhere displays its
 * content without a value, with no field for the slot.
 */
export const DitoCustomField = defineWidget<
  {},
  SlotsType<{ default(field?: CustomFieldSlotField): any }>
>('DitoCustomField', {
  hasContent: true,
  getSchema: (property: Schema | null, slots) =>
    property
      ? {
          type: 'component',
          component: markRaw(createCustomFieldComponent(property, slots))
        }
      : {
          type: 'component',
          label: false,
          component: markRaw(
            defineComponent({
              name: 'DitoCustomFieldContent',
              // Display content has no input that the container's id is for,
              // but fills the container like other components, with their
              // classes:
              inheritAttrs: false,
              setup(props, { attrs }) {
                return () => {
                  const { id, ...rest } = attrs
                  return h('div', rest, slots.default?.())
                }
              }
            })
          )
        }
}) as CustomFieldComponent

type SourceWidgetSlots = SlotsType<{
  /** The layout of the form of each item, with the context of the item. */
  default(context: SchemaContext): any
}>

const sourceProps = {
  collapsible: { type: [Boolean, String, Function], default: undefined },
  collapsed: { type: [Boolean, Function], default: undefined },
  creatable: { type: [Boolean, Object, Function], default: undefined },
  deletable: { type: [Boolean, Function], default: undefined }
}

/**
 * Edits the items of the array property `name`, laid out in its default slot,
 * which receives the context of each item, in which widgets edit the item's
 * properties. Items of several `forms` are laid out by their `type`, and
 * widgets without `name` edit the items of lists of values.
 */
export const DitoListField = defineSourceWidget<
  Pick<
    ListSchema,
    | 'collapsible'
    | 'collapsed'
    | 'creatable'
    | 'deletable'
    | 'draggable'
    | 'itemLabel'
  >
>('DitoListField', {
  props: {
    draggable: { type: [Boolean, Function], default: undefined },
    itemLabel: { type: [String, Function, Object, Boolean], default: undefined }
  },
  getSchema: ({ items, forms, orderKey, idKey }: Schema) => {
    const { form, itemAdapter } = forms ? {} : getArrayItemForm(items)
    return {
      type: 'list',
      ...(forms ? { forms } : { form }),
      wrapPrimitives: itemAdapter?.name,
      orderKey,
      idKey
    }
  }
})

/**
 * Edits the object property `name`, laid out in its default slot, which
 * receives the context of the object. Objects that are `nullable` can be
 * created and deleted.
 */
export const DitoObjectField = defineSourceWidget<
  Pick<ObjectSchema, 'collapsible' | 'collapsed' | 'creatable' | 'deletable'>
>('DitoObjectField', {
  getSchema: (property: Schema) => ({
    type: 'object',
    form: property,
    creatable: !!property.nullable,
    deletable: !!property.nullable
  })
})

const treeLevelProps = {
  itemLabel: { type: [String, Function, Object, Boolean], default: undefined },
  collapsed: { type: [Boolean, Function], default: undefined },
  deletable: { type: [Boolean, Function], default: undefined },
  draggable: { type: [Boolean, Function], default: undefined }
}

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
 * form of the selected item beside the tree, in its own route, and a
 * `DitoTreeLevel` in the default slot declares the next level.
 */
export const DitoTreeListField = defineComponent<
  WidgetProps<{ name: string } & TreeLevelProps>,
  WidgetEmits,
  string,
  TreeLevelSlots
>(
  (props, { emit, slots }) => {
    const { name, property, isRelevant, getContainerProps, renderWithBreaks } =
      useWidget(props)
    const levels = shallowReactive<TreeLevel[]>([])
    provide(treeLevelsKey, levels)
    const formSlot = shallowRef(slots.form)
    // Widgets without content always have a name and a property:
    const schema = createTreeLevelSchema(name!, property!, {
      props,
      formSlot,
      levels
    })
    const onChange = (context: SchemaContext) => emit('change', context)
    // Render the levels, which render nothing, so that they register, and the
    // tree once they did, as it claims the routes into them. Each render hands
    // the current `#form` slot to the forms of the items:
    const isMounted = ref(false)
    onMounted(() => {
      isMounted.value = true
    })
    return () => {
      formSlot.value = slots.form
      return isRelevant()
        ? [
            slots.default?.(),
            isMounted.value
              ? renderWithBreaks(
                  h(DitoContainer, getContainerProps({ ...schema, onChange }))
                )
              : null
          ]
        : null
    }
  },
  {
    name: 'DitoTreeListField',
    emits: ['change'],
    // The constructors can't express the types of the props:
    props: { ...widgetProps, ...treeLevelProps } as ComponentObjectPropsOptions<
      WidgetProps<{ name: string } & TreeLevelProps>
    >
  }
)

/**
 * Declares the level of the array property `name` of the items of the level
 * around it in a `DitoTreeListField`, with its own props and `#form` slot.
 */
export const DitoTreeLevel = defineComponent<
  { name: string } & TreeLevelProps,
  {},
  string,
  TreeLevelSlots
>(
  (props, { slots }) => {
    const parentLevels = inject(treeLevelsKey, null)
    if (!parentLevels) {
      throw new Error(
        `Unable to place the tree level '${props.name}' outside of trees.`
      )
    }
    const levels = shallowReactive<TreeLevel[]>([])
    provide(treeLevelsKey, levels)
    // Register the props and `#form` slot with the level around it while it's
    // mounted:
    const level = { props, formSlot: shallowRef(slots.form), levels }
    parentLevels.push(level)
    onUnmounted(() => parentLevels.splice(parentLevels.indexOf(level), 1))
    return () => {
      level.formSlot.value = slots.form
      return slots.default?.()
    }
  },
  {
    name: 'DitoTreeLevel',
    // The constructors can't express the types of the props:
    props: {
      name: { type: String, required: true },
      ...treeLevelProps
    } as ComponentObjectPropsOptions<{ name: string } & TreeLevelProps>
  }
)

// Lists and objects lay out the form of their items in their default slot,
// which receives the context of the item itself, e.g. `v-slot="context"`. The
// forms of the items provide the scopes of the widgets in them:
function defineSourceWidget<$Props>(
  widgetName: string,
  { props = {}, getSchema }: SourceWidgetDefinition
): DefineSetupFnComponent<
  WidgetProps<{ name: string } & $Props>,
  WidgetEmits,
  SourceWidgetSlots
> {
  return defineComponent(
    (props, { emit, slots }) => {
      const widget = useWidget(props)
      const schema = {
        // Widgets without content always have a property:
        ...getSchema(widget.property!),
        name: widget.name,
        inlined: true,
        onChange: (context: SchemaContext) => emit('change', context)
      }
      // Only passed with a default slot, see below:
      const renderItem = ({ context }: Context) => slots.default(context)
      return () =>
        widget.isRelevant()
          ? widget.renderWithBreaks(
              h(
                DitoContainer,
                widget.getContainerProps(schema),
                slots.default !== undefined
                  ? { default: renderItem }
                  : undefined
              )
            )
          : null
    },
    {
      name: widgetName,
      emits: ['change'],
      // The constructors can't express the types of the props:
      props: {
        ...widgetProps,
        ...sourceProps,
        ...props
      } as ComponentObjectPropsOptions<WidgetProps<{ name: string } & $Props>>
    }
  )
}

// The widgets render the type components of fields, with the display schema
// of the property's hints and of their props. Their `change` event is the one
// of the field, for edits of the user:
function defineWidget<$Props = {}, $Slots extends SlotsType = {}>(
  name: string,
  { props = {}, hasContent, getSchema }: WidgetDefinition
): DefineSetupFnComponent<WidgetProps<$Props>, WidgetEmits, $Slots> {
  return defineComponent(
    (props, { emit, slots }) => {
      const widget = useWidget(props, { hasContent })
      const schema = {
        ...getSchema(widget.property, slots),
        name: widget.name,
        onChange: (context: SchemaContext) => emit('change', context)
      }
      return () =>
        widget.isRelevant()
          ? widget.renderWithBreaks(
              h(DitoContainer, widget.getContainerProps(schema))
            )
          : null
    },
    {
      name,
      emits: ['change'],
      // The constructors can't express the types of the props:
      props: { ...widgetProps, ...props } as ComponentObjectPropsOptions<
        WidgetProps<$Props>
      >
    }
  )
}

// The schema of a tree level, with the schema of the level below it while one
// is registered. Its props are read from the level, so that the schemas only
// change with the registered levels:
function createTreeLevelSchema(
  name: string,
  { items, orderKey, idKey }: Schema,
  level: TreeLevel
): Schema {
  const { props, formSlot } = level
  const { itemLabel, collapsed, deletable, draggable } = toRefs(props)
  return reactive({
    type: 'tree-list',
    name,
    form: {
      ...items,
      component: markRaw(
        defineComponent({
          name: 'DitoTreeLevelForm',
          props: {
            schema: { type: Object, required: true },
            context: { type: Object as PropType<SchemaContext>, required: true }
          },
          setup: props => () => formSlot.value?.(props.context)
        })
      )
    },
    children: computed(() => {
      const { levels } = level
      if (levels.length > 1) {
        throw new Error(
          `Unsupported tree level with several child levels: '${
            levels.map(({ props }) => props.name).join(`', '`)
          }'.`
        )
      }
      const [child] = levels
      if (child) {
        const { name } = child.props
        const property = items.properties[name]
        if (!property) {
          throw new Error(`Unknown property '${name}'.`)
        }
        return createTreeLevelSchema(name, property, child)
      } else {
        return null
      }
    }),
    orderKey,
    idKey,
    itemLabel,
    collapsed,
    deletable,
    draggable,
    // Levels without a form have no items to edit:
    editable: computed(() => !!formSlot.value),
    mutate: true
  })
}

// The component of custom fields with a value, which passes the field to the
// slot, in an element that receives the container's attributes. Edits are done
// when the focus leaves the element, writes without focus right away:
function createCustomFieldComponent(property: Schema, slots: Slots) {
  return defineComponent({
    name: 'DitoCustomFieldContent',
    emits: ['update:modelValue', 'change', 'focus', 'blur'],
    props: {
      schema: { type: Object, required: true },
      context: { type: Object, required: true },
      modelValue: { type: null, default: undefined }
    },

    setup(props, { emit }) {
      // Widgets are only placed in forms, see `useWidget()`:
      const dataContext = useServices().dataContext!
      let isFocused = false
      let focusedValue: unknown
      const field = shallowReactive({
        // Read the value from the context, not the `modelValue` prop, which
        // only receives written values with the next render:
        get value() {
          return props.context.value
        },
        set value(value) {
          emit('update:modelValue', value)
          if (!isFocused) {
            emit('change')
          }
        },
        get errors() {
          const { dataPath } = props.context
          return dataContext.getErrors(dataPath)?.[dataPath] ?? null
        },
        property,

        // Validate the value like widgets do on blur, and return whether it's
        // valid:
        validate() {
          return dataContext.model.errors.validate(props.context.dataPath)
        }
      })
      // `focusin` and `focusout` bubble from the elements in the slot, unlike
      // `focus` and `blur`. Moving the focus between them is one edit:
      const onFocusin = () => {
        if (!isFocused) {
          isFocused = true
          focusedValue = props.context.value
          emit('focus')
        }
      }
      // The listeners are on the element below:
      const onFocusout = (event: FocusEvent) => {
        const element = event.currentTarget as Element
        if (!element.contains(event.relatedTarget as Node | null)) {
          isFocused = false
          if (!equals(props.context.value, focusedValue)) {
            emit('change')
          }
          emit('blur')
        }
      }
      return () => h('div', { onFocusin, onFocusout }, slots.default?.(field))
    }
  })
}
