import { defineType } from '../utils/schema/types.ts'
import { nestableTraits } from './traits.ts'
import { setupSchemaComponents } from '../utils/schema/setup.ts'
import type { Api } from '../utils/types.ts'
import DitoPanelType from './DitoPanelType.vue'

defineType({
  type: 'panel',
  component: DitoPanelType,
  // Panels share the data of their schema, nest theirs in it like sections, or
  // have their own `schema.data`:
  ...nestableTraits,
  generatesLabel: false,
  omitsSpacing: true,

  getPanelSchema(api, schema) {
    // The component schema is the panel schema. `getAllPanelEntries()` adds
    // its name to the paths of the item that holds it:
    return schema
  },

  async setupSchema({ schema, api }) {
    await setupSchemaComponents(api as Api, schema)
  }
})
