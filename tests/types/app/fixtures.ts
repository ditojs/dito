import type { Application } from '@ditojs/app'
import type { Model, ObjectionAdapter } from '@ditojs/objection'

// Test model types that don't narrow `id` from `Id` to avoid
// variance issues with QueryBuilder's PartialModelObject<M>.
export interface Item extends Model {
  title: string
  active: boolean
}

export interface User extends Model {
  name: string
  email: string
  items: Item[]
}

export const app = {} as Application

export const adapter = {} as ObjectionAdapter<{
  Item: typeof Model
  User: typeof Model
}>
