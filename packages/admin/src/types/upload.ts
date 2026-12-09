import { type Context, defineType } from '../utils/schema/types.ts'
import { getStoredFiles } from '../utils/upload.ts'
import { getMultipleValue } from '../utils/schema/value.ts'
import DitoUploadType from './DitoUploadType.vue'

defineType({
  type: 'upload',
  component: DitoUploadType,
  defaultValue: (context: Context) =>
    getMultipleValue(context.schema, context) ? [] : null,
  getProperty: (schema, context) =>
    getMultipleValue(schema, context)
      ? { type: 'array', items: { type: 'asset' } }
      : { type: 'asset' },

  serializeValue(context) {
    const files = getStoredFiles(context.value)
    return getMultipleValue(context.schema, context) ? files : files[0] || null
  }
})
