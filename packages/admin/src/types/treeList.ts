import { defineType } from '../utils/schema/types.ts'
import { sourceTraits } from './traits.ts'
import {
  resolveSchemaComponents,
  setupSchemaComponent,
  assertRemovedSchemaKeys
} from '../utils/schema/setup.ts'
import DitoTreeListType from './DitoTreeListType.vue'
import type { TypeDescriptor } from '../utils/schema/types.ts'
import type { Api } from '../utils/types.ts'

const treeTraits: Omit<TypeDescriptor, 'type'> = {
  ...sourceTraits,
  component: DitoTreeListType,
  // The forms of their children are routed next to theirs:
  hasEmbeddedForms: true,

  getChildSourceSchemas(schema) {
    return schema.children ? [schema.children] : []
  },

  async setupSchema({ schema, api, name }) {
    assertRemovedSchemaKeys(schema, name, {
      open: `'collapsed'`,
      expanded: `'collapsed: false'`,
      properties: `'details'`
    })
    const { children } = schema
    if (children) {
      // Change the schema in place, as setup and the data walk are keyed by
      // schema identity:
      children.type = 'tree-list'
    }
    await Promise.all([
      resolveSchemaComponents(schema.details),
      sourceTraits.setupSchema({ schema, api, name }),
      children && setupSchemaComponent(api as Api, children, children.name)
    ])
  }
}

defineType({ ...treeTraits, type: 'tree-list', sourceType: 'list' })
defineType({ ...treeTraits, type: 'tree-object', sourceType: 'object' })
