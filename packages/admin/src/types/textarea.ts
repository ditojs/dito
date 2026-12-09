import { defineType } from '../utils/schema/types.ts'
import { textTraits } from './traits.ts'
import DitoTextareaType from './DitoTextareaType.vue'

defineType({
  type: 'textarea',
  component: DitoTextareaType,
  ...textTraits
})
