import type { Application } from '../app/Application.ts'
import type { AppAdapter } from '../adapters.ts'

export type NamedAdapter = [name: string, adapter: AppAdapter]

export function extractAdapterArg(args: string[]): {
  adapterName: string | undefined
  rest: string[]
} {
  let adapterName: string | undefined
  const rest: string[] = []
  for (const arg of args) {
    if (arg.startsWith('--adapter=')) {
      adapterName = arg.slice('--adapter='.length)
    } else {
      rest.push(arg)
    }
  }
  return { adapterName, rest }
}

export function selectAdapters(
  app: Application,
  adapterName?: string
): NamedAdapter[] {
  const entries = Object.entries<AppAdapter>(app.adapters)
  if (entries.length === 0) {
    throw new Error(
      'No adapters are registered on this application. ' +
      'If running from a linked source checkout, you may need ' +
      'NODE_OPTIONS=--conditions=@ditojs/source.'
    )
  }
  if (adapterName !== undefined) {
    const match = entries.find(([name]) => name === adapterName)
    if (!match) {
      throw new Error(`Unknown adapter: '${adapterName}'.`)
    }
    return [match]
  }
  return entries
}
