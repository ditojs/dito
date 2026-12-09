import { computed } from 'vue'
import { defineType } from '../utils/schema/types.ts'
import { sourceTraits } from './traits.ts'
import {
  resolveSchemaComponent,
  resolveSchemaComponents
} from '../utils/schema/setup.ts'
import { createFiltersPanel } from '../utils/filter.ts'
import DitoListType from './DitoListType.vue'
import type { Api } from '../utils/types.ts'

defineType({
  type: 'list',
  component: DitoListType,
  ...sourceTraits,
  sourceType: 'list',
  hasLabelButtons: true,
  alignsBelowLabels: false,

  getPanelSchema(api, schema, dataPath, services) {
    const { filters } = schema
    if (filters) {
      return createFiltersPanel(
        api as Api,
        filters,
        computed({
          get() {
            return services!.sourceContext!.listQuery.query
          },

          // Only reset the page that the panel clears when the query changes:
          set({ page, ...query }) {
            services!.sourceContext!.listQuery.update(query, {
              resetPage: true
            })
          }
        }),
        services
      )
    }
  },

  async setupSchema({ schema, api, name }) {
    if (schema.clipboard && schema.resource) {
      console.warn(
        `Unsupported 'clipboard' in lists with 'resource': '${name}'.`
      )
    }
    await Promise.all([
      resolveSchemaComponent(schema),
      resolveSchemaComponents(schema.columns),
      sourceTraits.setupSchema({ schema, api, name })
    ])
  }
})
