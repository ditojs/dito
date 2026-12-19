import { defineType } from '../utils/schema/types.ts'
import { textTraits } from './traits.ts'
import DitoTextType from './DitoTextType.vue'

defineType({
  type: [
    'text',
    'email',
    'url',
    'hostname',
    'domain',
    'tel',
    'password',
    'creditcard'
  ],
  component: DitoTextType,
  hasInputAffixes: true,
  ...textTraits,

  getProperty({ type }) {
    // The formats of the server, which lacks `domain` and `creditcard`:
    const format = (
      {
        email: 'email',
        url: 'uri',
        hostname: 'hostname'
      } as Record<string, string>
    )[type]
    return type === 'password'
      ? { type: 'password' }
      : format
        ? { type: 'string', format }
        : { type: 'string' }
  },

  getValidations({ schema }) {
    const validationName = (
      {
        email: 'email',
        url: 'url',
        hostname: 'hostname',
        domain: 'domain',
        password: 'password',
        creditcard: 'creditcard'
      } as Record<string, string>
    )[schema.type]
    return validationName ? { [validationName]: true } : {}
  }
})
