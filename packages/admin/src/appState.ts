import { parseUserAgent } from './utils/agent.ts'

export default {
  agent: parseUserAgent(navigator.userAgent || '')
}
