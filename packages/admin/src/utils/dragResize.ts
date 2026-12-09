interface ResizeOptions {
  element: Element
  onResize: (height: number) => void
}

// Capture the pointer, so the drag continues outside of the handle:
export function startDragResize(
  event: PointerEvent,
  { element, onResize }: ResizeOptions
): void {
  if (event.button !== 0) return
  // The handle listens to the event:
  const handle = event.currentTarget as HTMLElement
  const { pointerId, clientY: startY } = event
  const startHeight = getHeight(element)
  const controller = new AbortController()
  const { signal } = controller

  const resize = (event: PointerEvent) => {
    if (event.pointerId === pointerId) {
      onResize(Math.max(startHeight + event.clientY - startY, 0))
    }
  }

  const stop = (event: PointerEvent) => {
    if (event.pointerId === pointerId) {
      controller.abort()
    }
  }

  handle.setPointerCapture(pointerId)
  handle.addEventListener('pointermove', resize, { signal })
  handle.addEventListener(
    'pointerup',
    event => {
      resize(event)
      stop(event)
    },
    { signal }
  )
  handle.addEventListener('pointercancel', stop, { signal })
  handle.addEventListener('lostpointercapture', stop, { signal })
}

const resizeDirectionsByKey: Record<string, number> = {
  ArrowUp: -1,
  ArrowDown: 1
}

// Resize by one step of the element's font size, or by ten with Shift:
export function resizeByArrowKey(
  event: KeyboardEvent,
  { element, onResize }: ResizeOptions
): void {
  const direction = resizeDirectionsByKey[event.key]
  if (direction) {
    event.preventDefault()
    const fontSize = parseFloat(getComputedStyle(element).fontSize)
    const step = event.shiftKey ? 10 * fontSize : fontSize
    onResize(Math.max(getHeight(element) + direction * step, 0))
  }
}

function getHeight(element: Element): number {
  return parseFloat(getComputedStyle(element).height)
}
