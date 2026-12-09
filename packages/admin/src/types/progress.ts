import { defineType } from '../utils/schema/types.ts'
import { numberTraits } from './traits.ts'
import DitoProgressType from './DitoProgressType.vue'

defineType({
  type: 'progress',
  component: DitoProgressType,
  ...numberTraits
})
