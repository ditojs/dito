import { defineType } from '../utils/schema/types.ts'
import { textTraits } from './traits.ts'
import DitoCodeType from './DitoCodeType.vue'

defineType({
  type: 'code',
  component: DitoCodeType,
  ...textTraits
})
