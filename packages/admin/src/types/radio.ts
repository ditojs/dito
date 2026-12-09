import { defineType } from '../utils/schema/types.ts'
import { optionsTraits } from './traits.ts'
import DitoRadioType from './DitoRadioType.vue'

defineType({
  type: 'radio',
  component: DitoRadioType,
  ...optionsTraits,
  defaultWidth: 'auto'
})
