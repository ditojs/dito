import Sortable from 'sortablejs'
import { mountForm, type Vm } from '../test/mount.ts'
import DitoDraggable from './DitoDraggable.vue'

const scan = {
  key: 'scan.pdf',
  name: 'scan.pdf',
  size: 12_000,
  type: 'application/pdf'
}
const cover = {
  key: 'cover.png',
  name: 'cover.png',
  size: 2_500_000,
  type: 'image/png'
}

describe('DitoDraggable', () => {
  it('keeps its children when it becomes draggable', async () => {
    // Uploads are only draggable with more than one file:
    const { findField, data, settle } = await mountForm({
      schema: {
        fields: {
          attachments: { type: 'upload', multiple: true, draggable: true }
        }
      },
      data: { attachments: [scan] }
    })
    const getBody = () =>
      findField('attachments').find<HTMLElement>('tbody').element
    const body = getBody()
    const row = body.querySelector('tr')
    expect(Sortable.get(body)!.option('disabled')).toBe(true)
    data.attachments.push(cover)
    await settle()
    expect(getBody()).toBe(body)
    expect(body.querySelector('tr')).toBe(row)
    expect(Sortable.get(body)!.option('disabled')).toBe(false)
    data.attachments.pop()
    await settle()
    expect(Sortable.get(body)!.option('disabled')).toBe(true)
  })

  it('marks itself while an item is chosen', async () => {
    const { wrapper } = await mountForm({
      schema: {
        fields: {
          attachments: { type: 'upload', multiple: true, draggable: true }
        }
      },
      data: { attachments: [scan, cover] }
    })
    const draggable = wrapper.findComponent<Vm>(DitoDraggable)
    draggable.vm.sortableOptions.onChoose({})
    await draggable.vm.$nextTick()
    expect(draggable.classes()).toContain('dito-draggable--chosen')
    draggable.vm.sortableOptions.onUnchoose({})
    await draggable.vm.$nextTick()
    expect(draggable.classes()).not.toContain('dito-draggable--chosen')
  })

  it('clears `isDragging` on the first mouse event after the drag', async () => {
    const { wrapper } = await mountForm({
      schema: {
        fields: {
          attachments: { type: 'upload', multiple: true, draggable: true }
        }
      },
      data: { attachments: [scan, cover] }
    })
    const { vm } = wrapper.findComponent<Vm>(DitoDraggable)
    const moveMouse = () =>
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    // Ending twice must not leave the handlers of the first end behind:
    vm.sortableOptions.onStart({})
    vm.sortableOptions.onEnd({})
    vm.sortableOptions.onEnd({})
    expect(vm.isDragging).toBe(true)
    moveMouse()
    expect(vm.isDragging).toBe(false)
    // No handler of the previous drags clears the next one:
    vm.sortableOptions.onStart({})
    moveMouse()
    expect(vm.isDragging).toBe(true)
  })
})
