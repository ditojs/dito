import { isPlainObject, isHtml, asHtml } from '@ditojs/utils'

// Content is text unless it's marked with `html`. Labels and affixes hold it as
// `text`, and app code may return any other value:
export function getContent(content: any): any {
  return isPlainObject(content) ? content.text : content
}

export function getHtml(content: unknown): string | null {
  content = getContent(content)
  return content != null ? asHtml(content) : null
}

export function getText(content: any): string | null {
  content = getContent(content)
  return isHtml(content) ? getTextFromHtml(content.value) : (content ?? null)
}

// Unlike `stripHtml()`, also unescape characters. Documents that `DOMParser`
// creates are inert: they don't run scripts or load images.
export function getTextFromHtml(
  html: string | null | undefined
): string | null {
  if (html == null) return null
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  // Elements always have text content:
  return body.textContent!.trim()
}
