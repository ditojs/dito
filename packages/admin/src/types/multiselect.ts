import { defineType } from '../utils/schema/types.ts'
import { optionsTraits } from './traits.ts'
import DitoMultiselectType from './DitoMultiselectType.vue'

defineType({
  type: 'multiselect',
  component: DitoMultiselectType,
  hasInputAffixes: true,
  hasSearch: true,
  ...optionsTraits
})
