/**
 * Strips HTML tags from the string.
 * @param html The string to strip.
 * @returns The newly stripped string.
 */
export function stripHtml(
  html: string | number | boolean | null | undefined
): string {
  return html != null
    ? html
        .toString()
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .trim()
    : ''
}
