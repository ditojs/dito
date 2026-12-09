import { defineType } from '../utils/schema/types.ts'
import DitoButtonType from './DitoButtonType.vue'

const buttonTraits = {
  component: DitoButtonType,
  defaultValue: undefined,
  defaultExclude: true,
  defaultWidth: 'auto',
  generatesLabel: false
}

defineType({ ...buttonTraits, type: 'button' })
defineType({ ...buttonTraits, type: 'submit', submitsData: true })
