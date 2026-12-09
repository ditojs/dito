import { defineType } from '../utils/schema/types.ts'
import { numberTraits } from './traits.ts'
import DitoNumberType from './DitoNumberType.vue'

defineType({
  type: ['number', 'integer'],
  component: DitoNumberType,
  hasInputAffixes: true,
  ...numberTraits
})
