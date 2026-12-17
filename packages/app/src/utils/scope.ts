export function getScope(expr: string) {
  // See if this an graph scope, and if so, remove the trailing ^ for
  // internal handling.
  const graph = expr?.[0] === '^'
  const scope = graph ? expr.slice(1) : expr
  return { scope, graph }
}
