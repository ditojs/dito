import { defineType } from '../utils/schema/types.ts'
import DitoCheckboxType from './DitoCheckboxType.vue'

defineType({
  type: 'checkbox',
  component: DitoCheckboxType,
  getProperty: () => ({ type: 'boolean' })
})
