import { defineType } from '../utils/schema/types.ts'
import { numberTraits } from './traits.ts'
import DitoSliderType from './DitoSliderType.vue'

defineType({
  type: 'slider',
  component: DitoSliderType,
  ...numberTraits
})
