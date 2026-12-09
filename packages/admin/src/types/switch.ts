import { defineType } from '../utils/schema/types.ts'
import DitoSwitchType from './DitoSwitchType.vue'

defineType({
  type: 'switch',
  component: DitoSwitchType,
  defaultValue: false,
  defaultWidth: 'auto',
  getProperty: () => ({ type: 'boolean' })
})
