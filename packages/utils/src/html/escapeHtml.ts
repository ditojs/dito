const entities: Record<string, string> = {
  '"': '&quot;',
  [`'`]: '&#39;',
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;'
}

/**
 * Escapes double and single quotes, ampersands, and angle brackets
 * (`"'&<>`).
 *
 * @param html The html to escape.
 * @returns The newly escaped html.
 */
export function escapeHtml(
  html: string | number | boolean | null | undefined
): string {
  return html != null
    ? html.toString().replace(/["'&<>]/g, chr => entities[chr])
    : ''
}
