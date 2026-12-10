import { vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { h, Transition } from 'vue'
import TransitionHeight from './TransitionHeight.vue'

interface TransitionHooks {
  name: string
  onEnter(element: Element): void
  onAfterEnter(element: Element): void
  onLeave(element: Element): void
}

// Returns the hooks that `TransitionHeight` passes to `Transition`.
function getTransitionProps() {
  const wrapper = mount(TransitionHeight)
  // @vue/test-utils replaces `Transition` with a stub that takes its props:
  const transition = wrapper.findComponent(Transition) as unknown as VueWrapper
  return transition.props() as TransitionHooks
}

describe('TransitionHeight', () => {
  it('renders its content without transition when disabled', () => {
    const wrapper = mount(TransitionHeight, {
      props: { enabled: false },
      slots: { default: () => h('div', { class: 'chapter' }, 'Chapter') }
    })
    expect(wrapper.find('.chapter').text()).toBe('Chapter')
  })

  it('renders its content in a `dito-height` transition by default', () => {
    const wrapper = mount(TransitionHeight, {
      slots: { default: () => h('div', { class: 'chapter' }, 'Chapter') }
    })
    expect(wrapper.find('.chapter').exists()).toBe(true)
    expect(getTransitionProps().name).toBe('dito-height')
  })

  describe('hooks', () => {
    let element: HTMLElement
    let heights: unknown[]
    let computedHeight: string
    let isEntering: boolean

    beforeEach(() => {
      // Record the heights that the hooks set, in order:
      heights = []
      isEntering = true
      element = {
        classList: {
          contains: (name: string) => (
            name === 'dito-height-enter-active' && isEntering
          )
        },
        style: {
          get height() {
            return heights.at(-1)
          },
          set height(height: unknown) {
            heights.push(height)
          }
        }
      } as unknown as HTMLElement
      computedHeight = '120px'
      vi.spyOn(window, 'getComputedStyle').mockImplementation(
        () => ({ height: computedHeight }) as CSSStyleDeclaration
      )
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    const nextFrames = () =>
      new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )

    it('grows entering elements to their height once laid out', async () => {
      const { onEnter } = getTransitionProps()
      onEnter(element)
      expect(heights).toEqual([])
      // Their content may still change its layout, e.g. its vertical labels:
      computedHeight = '116px'
      await nextFrames()
      expect(heights).toEqual(['auto', 0, '116px'])
    })

    it(`doesn't grow elements that stopped entering before`, async () => {
      const { onEnter } = getTransitionProps()
      onEnter(element)
      isEntering = false
      await nextFrames()
      expect(heights).toEqual([])
    })

    it('releases the height once entered', () => {
      const { onAfterEnter } = getTransitionProps()
      element.style.height = '120px'
      onAfterEnter(element)
      expect(element.style.height).toBe(null)
    })

    it('shrinks the height of leaving elements to zero', () => {
      const { onLeave } = getTransitionProps()
      computedHeight = '80px'
      onLeave(element)
      expect(heights).toEqual(['80px', 0])
    })
  })
})
