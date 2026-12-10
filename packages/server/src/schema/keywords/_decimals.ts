import { keywords } from '@ditojs/schema'

const { validate, message } = keywords.decimals

type Setting = Parameters<typeof validate>[1]

export const decimals = {
  type: ['number', 'integer'],
  metaSchema: {
    anyOf: [
      { type: 'integer', minimum: 0 },
      { const: '*' }
    ]
  },
  errors: false,
  validate: (setting: Setting, value: number) => validate(value, setting),
  // Report the shared message of `@ditojs/schema` as Ajv's own:
  error: { message: ({ schema }: { schema: Setting }) => message(schema) }
}
