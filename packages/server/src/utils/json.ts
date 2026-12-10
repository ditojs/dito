export function formatJson(json: unknown, indented = true) {
  return JSON.stringify(json, null, indented ? 2 : 0)
}
