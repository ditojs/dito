<script lang="ts">
import {
  defineComponent,
  h,
  provide,
  type ComponentObjectPropsOptions
} from 'vue'
import DitoContainer from './DitoContainer.vue'
import {
  useWidget,
  widgetProps,
  type LayoutProps
} from '../composables/useWidget.ts'
import { appendDataPath } from '../utils/data.ts'
import { propertyScopeKey } from '../utils/keys.ts'

type SectionProps = LayoutProps & {
  /**
   * The name of the section, or with `nested` the object property whose
   * `properties` the widgets in it edit.
   */
  name: string
  /** Whether the widgets in it edit the object property `name`. */
  nested?: boolean
  collapsible?: boolean
  collapsed?: boolean
}

/**
 * Lays out widgets in a section, of the object property `name` if it's
 * `nested`. Collapsed sections show that their widgets have errors, and open
 * to reveal them.
 */
export default defineComponent<SectionProps>(
  (props, { slots }) => {
    const { name, nested } = props
    const {
      scope,
      property,
      isRelevant,
      getContainerProps,
      renderWithBreaks
    } = useWidget(props, { isLayout: true, nested })
    if (nested) {
      // Nested sections have a property, or `useWidget()` throws:
      const { properties } = property!
      if (!properties) {
        throw new Error(
          `Unable to place '${name}' in a section: It has no 'properties'.`
        )
      }
      // The scope of the widgets in the slot:
      provide(propertyScopeKey, {
        properties,
        node: scope.node.getNode(name),
        get data() {
          return scope.data[name]
        },
        get dataPath() {
          return appendDataPath(scope.dataPath, name)
        }
      })
    }
    return () =>
      isRelevant()
        ? renderWithBreaks(
            h(DitoContainer, getContainerProps({ type: 'section', name }), {
              default: () => slots.default?.()
            })
          )
        : null
  },
  {
    name: 'DitoSection',
    // The constructors can't express the types of the props:
    props: {
      name: { type: String, required: true },
      nested: { type: Boolean, default: false },
      label: widgetProps.label,
      width: widgetProps.width,
      align: widgetProps.align,
      break: widgetProps.break,
      class: widgetProps.class,
      info: widgetProps.info,
      collapsible: { type: Boolean, default: undefined },
      collapsed: { type: Boolean, default: undefined }
    } as ComponentObjectPropsOptions<SectionProps>
  }
)
</script>
