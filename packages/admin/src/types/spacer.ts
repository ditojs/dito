import { defineType } from '../utils/schema/types.ts'
import DitoSpacerType from './DitoSpacerType.vue'

defineType({
  type: 'spacer',
  component: DitoSpacerType,
  defaultValue: undefined,
  defaultExclude: true,
  generatesLabel: false
})
