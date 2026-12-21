import type { ModelProperties } from '@ditojs/objection'
import { UserModel } from '@ditojs/objection'

export class User extends UserModel {
  declare id: number
  declare username: string
  declare email: string
  declare hash: string

  // A getter, as `UserMixin` defines `properties` as one:
  static override get properties(): ModelProperties {
    return {
      username: {
        type: 'string',
        required: true
      },
      email: {
        type: 'string',
        format: 'email'
      }
    }
  }
}
