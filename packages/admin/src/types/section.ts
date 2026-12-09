import { defineType } from '../utils/schema/types.ts'
import { nestableTraits } from './traits.ts'
import {
  resolveSchemaComponent,
  setupSchemaComponents
} from '../utils/schema/setup.ts'
import { getItemFormSchema } from '../utils/schema/lookup.ts'
import { isCompact, hasNestedData } from '../utils/schema/structure.ts'
import type { Api } from '../utils/types.ts'
import DitoSectionType from './DitoSectionType.vue'

defineType({
  type: 'section',
  component: DitoSectionType,
  ...nestableTraits,
  generatesLabel: false,
  alignsBelowLabels: false,

  // The form's header shows the label, except in layouts and compact forms.
  // The form can depend on the item:
  hasLabel: context => (
    !!context.schema.component ||
    isCompact(
      getItemFormSchema(
        context.schema,
        hasNestedData(context.schema) ? context.value : context.item,
        context
      )
    )
  ),

  async setupSchema({ schema, api, name }) {
    // Layouts replace the section's header and its tabs:
    if (schema.component) {
      for (const key of ['tabs', 'collapsible', 'clipboard']) {
        if (schema[key]) {
          throw new Error(
            `Unsupported '${key}' in sections with 'component': '${name}'.`
          )
        }
      }
    }
    await Promise.all([
      setupSchemaComponents(api as Api, schema),
      resolveSchemaComponent(schema)
    ])
  }
})
