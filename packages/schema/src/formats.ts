import { z } from 'zod'

// The formats of JSON Schema, and Dito.js' own:
export const formats: Record<string, z.ZodType> = {
  date: z.iso.date(),
  time: z.iso.time(),
  datetime: z.iso.datetime({ offset: true }),
  // The pattern of ajv-formats, as 7.x checked emails, instead of the stricter
  // one of Zod:
  email: z.email({
    pattern:
      /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i
  }),
  uri: z.url(),
  url: z.url(),
  uuid: z.uuid(),
  hostname: z.hostname(),
  ipv4: z.ipv4(),
  ipv6: z.ipv6(),
  // The hex colors that the admin's color type stores: `#rgb`, `#rgba`,
  // `#rrggbb` or `#rrggbbaa`:
  color: z
    .string()
    .regex(
      /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
      'must be a hex color'
    )
}
