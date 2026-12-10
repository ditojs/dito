import { UserMixin } from '../mixins/index.ts'
import { Model } from './Model.ts'
import type { UserModelClass } from '../mixins/UserMixin.ts'

export const UserModel = UserMixin(Model)

// The instances of any user model class:
export interface UserModel extends Model {
  constructor: UserModelClass
}
