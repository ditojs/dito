import { defineType } from '../utils/schema/types.ts'
import { optionsTraits } from './traits.ts'
import DitoCheckboxesType from './DitoCheckboxesType.vue'

defineType({
  type: 'checkboxes',
  component: DitoCheckboxesType,
  ...optionsTraits,
  defaultWidth: 'auto',
  defaultMultiple: true
})
