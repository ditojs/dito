import type { ModelProperties } from '@ditojs/objection'
import { UserModel } from '@ditojs/objection'

export class User extends UserModel {
  declare id: number
  declare username: string

  static override properties: ModelProperties = {
    username: {
      type: 'string',
      required: true
    }
  }
}
