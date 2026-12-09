import { shallowRef } from 'vue'

// Only targets let files be dropped, so the browser doesn't open files dropped
// elsewhere.

export class FileDropTargets {
  #targets = new Set<Element>()
  #isDraggingFiles = shallowRef(false)
  // `dragenter` and `dragleave` are triggered for each element:
  #enteredElementCount = 0

  get isDraggingFiles() {
    return this.#isDraggingFiles.value
  }

  get hasTargets() {
    return this.#targets.size > 0
  }

  add(element: Element): () => void {
    this.#targets.add(element)
    return () => {
      this.#targets.delete(element)
    }
  }

  isInTarget(node: Node | null): boolean {
    for (const target of this.#targets) {
      if (target.contains(node)) {
        return true
      }
    }
    return false
  }

  getDocumentEventHandlers() {
    return {
      dragenter: (event: DragEvent) => this.#onDragEnter(event),
      dragleave: (event: DragEvent) => this.#onDragLeave(event),
      dragover: (event: DragEvent) => this.#onDragOver(event),
      drop: (event: DragEvent) => this.#onDrop(event)
    }
  }

  #onDragEnter(event: DragEvent) {
    if (isDraggingFiles(event)) {
      this.#enteredElementCount++
      if (this.#enteredElementCount === 1 && this.hasTargets) {
        this.#isDraggingFiles.value = true
      }
    }
  }

  #onDragLeave(event: DragEvent) {
    if (isDraggingFiles(event) && this.#enteredElementCount > 0) {
      this.#enteredElementCount--
      if (this.#enteredElementCount === 0) {
        this.#isDraggingFiles.value = false
      }
    }
  }

  #onDragOver(event: DragEvent) {
    // Drags of files have a `dataTransfer`, and their targets are nodes:
    if (isDraggingFiles(event)) {
      if (this.isInTarget(event.target as Node | null)) {
        // The target allows the drop by preventing the default itself.
        event.dataTransfer!.dropEffect = 'copy'
      } else {
        // Prevent the browser from opening the files:
        event.preventDefault()
        event.dataTransfer!.dropEffect = 'none'
      }
    }
  }

  #onDrop(event: DragEvent) {
    if (isDraggingFiles(event)) {
      this.#enteredElementCount = 0
      this.#isDraggingFiles.value = false
    }
  }
}

function isDraggingFiles(event: DragEvent): boolean {
  return !!event.dataTransfer?.types?.includes('Files')
}
