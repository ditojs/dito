import { UserMixin } from '../mixins/index.ts'
import { Model } from './Model.ts'
import type { UserModelClass } from '../mixins/UserMixin.ts'

export class UserModel extends UserMixin(Model) {}

// The instances of any user model class:
export interface UserModel extends Model {
  constructor: UserModelClass
}
