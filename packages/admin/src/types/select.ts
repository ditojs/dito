import { defineType } from '../utils/schema/types.ts'
import { optionsTraits } from './traits.ts'
import DitoSelectType from './DitoSelectType.vue'

defineType({
  type: 'select',
  component: DitoSelectType,
  hasInputAffixes: true,
  ...optionsTraits
})
