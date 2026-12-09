import { defineType } from '../utils/schema/types.ts'
import { sourceTraits } from './traits.ts'
import { resolveSchemaComponent } from '../utils/schema/setup.ts'
import DitoObjectType from './DitoObjectType.vue'

defineType({
  type: 'object',
  component: DitoObjectType,
  ...sourceTraits,
  sourceType: 'object',
  hasLabelButtons: true,
  alignsBelowLabels: false,

  async setupSchema({ schema, api, name }) {
    await Promise.all([
      resolveSchemaComponent(schema),
      sourceTraits.setupSchema({ schema, api, name })
    ])
  }
})
