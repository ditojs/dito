import options from './options.ts'
import properties from './properties.ts'
import relations from './relations.ts'
import schema from './schema.ts'
import assets from './assets.ts'
import hooks from './hooks.ts'

export default {
  // Export options first, as other definitions may rely on them, e.g. UserMixin
  options,
  properties,
  relations,
  schema,
  assets,
  hooks
}
