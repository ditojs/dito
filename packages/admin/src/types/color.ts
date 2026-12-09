import { defineType } from '../utils/schema/types.ts'
import { colorTraits } from './traits.ts'
import DitoColorType from './DitoColorType.vue'

defineType({
  ...colorTraits,
  type: 'color',
  component: DitoColorType,
  hasInputAffixes: true,

  setupSchema({ schema }) {
    if (schema.colorFormat === 'name') {
      throw new Error(`Unsupported color format: 'name'.`)
    }
  }
})
