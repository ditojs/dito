import { inject } from 'vue'
import { schemaContextKey } from '../utils/keys.ts'
import type { SchemaContext } from '../schema/index.ts'

/**
 * Returns the context of the form or page, or of the list item, that the
 * calling component is in.
 */
export function useDitoContext<$Item = any>(): SchemaContext<$Item> {
  const context = inject(schemaContextKey, null)
  if (!context) {
    throw new Error('Unable to use the context outside of forms.')
  }
  // The contexts are untyped internally, `$Item` types them for the caller:
  return context as SchemaContext<$Item>
}
