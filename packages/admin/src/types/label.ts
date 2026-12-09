import { defineType } from '../utils/schema/types.ts'
import DitoLabelType from './DitoLabelType.vue'

defineType({
  type: 'label',
  component: DitoLabelType,
  defaultExclude: true,
  generatesLabel: false,
  rendersLabel: true
})
