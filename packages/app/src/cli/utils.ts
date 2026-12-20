import type { Application } from '../app/Application.ts'
import { getAdapter, getAdapters, type AppAdapter } from '../adapters.ts'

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
): AppAdapter[] {
  if (adapterName !== undefined) {
    const adapter = getAdapter(app, adapterName)
    if (!adapter) {
      throw new Error(`Unknown adapter: '${adapterName}'.`)
    }
    return [adapter]
  }
  return getAdapters(app)
}
