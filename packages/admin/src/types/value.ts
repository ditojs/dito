import { defineType } from '../utils/schema/types.ts'
import DitoValueType from './DitoValueType.vue'

defineType({
  type: 'value',
  component: DitoValueType,
  defaultValue: undefined,
  defaultVisible: false,
  resolvesValue: true,
  getProperty: () => ({})
})
