/**
 * Strips HTML tags from the string.
 * @param html The string to strip.
 * @returns The newly stripped string.
 */
export function stripHtml(html: string | null | undefined): string {
  if (html != null) {
    const text = html
      .toString()
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
    // Only scan up to the last `>`, as no `<` after it can start a tag:
    const end = text.lastIndexOf('>') + 1
    const stripped = text.slice(0, end).replace(/<[^>]+>/g, '')
    return (stripped + text.slice(end)).trim()
  }
  return ''
}
