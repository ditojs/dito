import { defineType } from '../utils/schema/types.ts'
import { textTraits } from './traits.ts'
import DitoMarkupType from './DitoMarkupType.vue'

defineType({
  type: 'markup',
  component: DitoMarkupType,
  ...textTraits
})
