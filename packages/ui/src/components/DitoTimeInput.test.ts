import {
  flushPromises,
  mount,
  type VueWrapper
} from '@vue/test-utils'
import { CalendarDateTime, Time } from '@internationalized/date'
import { TimeFieldRoot } from 'reka-ui'
import DitoTimeInput from './DitoTimeInput.vue'

type TimeInputProps = InstanceType<typeof DitoTimeInput>['$props']

describe('DitoTimeInput', () => {
  let wrapper: VueWrapper<InstanceType<typeof DitoTimeInput>> | null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountTimeInput(
    options: {
      props?: TimeInputProps
      attrs?: Record<string, string>
      slots?: Record<string, string>
    } = {}
  ) {
    wrapper = mount(DitoTimeInput, { attachTo: document.body, ...options })
    return wrapper
  }

  const findParts = () => wrapper!.findAll<HTMLElement>('[role="spinbutton"]')
  const findPanel = () => wrapper!.find('.dito-time-panel')

  async function focusPart(index: number) {
    findParts()[index].element.focus()
    await flushPromises()
  }

  it('shows the disabled and error states of `DitoInput`', () => {
    mountTimeInput({
      props: { disabled: true },
      attrs: { 'aria-invalid': 'true' }
    })
    expect(wrapper!.find('.dito-input').classes()).toEqual(
      expect.arrayContaining(['dito-input--disabled', 'dito-input--has-errors'])
    )
    expect(findParts()[0].attributes('aria-disabled')).toBe('true')
  })

  it('shows `placeholder` until a part is entered', async () => {
    mountTimeInput({ props: { placeholder: 'Opens at' } })
    const segments = wrapper!.find('.dito-date-segments')
    expect(segments.find('.dito-date-segments__placeholder').text()).toBe(
      'Opens at'
    )
    expect(segments.classes()).not.toContain('dito-date-segments--entered')
    // The text isn't reka-ui's `placeholder`, its value to start from:
    expect(wrapper!.findComponent(TimeFieldRoot).props('placeholder')).toBe(
      undefined
    )
    await wrapper!.setProps({ modelValue: new Time(9, 15) })
    expect(segments.classes()).toContain('dito-date-segments--entered')
  })

  it('hides the empty parts only behind `placeholder`', () => {
    // The styles hide the parts that follow the placeholder:
    const selector =
      '.dito-date-segments__placeholder ~ .dito-date-segments__part'
    mountTimeInput()
    expect(wrapper!.find('.dito-date-segments__part').exists()).toBe(true)
    expect(wrapper!.find(selector).exists()).toBe(false)
    wrapper!.unmount()
    mountTimeInput({ props: { placeholder: 'From' } })
    expect(wrapper!.find(selector).exists()).toBe(true)
  })

  it('focuses its first part', () => {
    mountTimeInput()
    wrapper!.vm.focus()
    expect(document.activeElement).toBe(findParts()[0].element)
  })

  it('opens the time panel with its button, and focuses the first part', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    expect(findPanel().exists()).toBe(false)
    await wrapper!.find('button[aria-label="Choose time"]').trigger('click')
    await flushPromises()
    expect(findPanel().exists()).toBe(true)
    expect(document.activeElement).toBe(findParts()[0].element)
  })

  it('opens the time panel when a part is focused, and keeps the focus', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    await focusPart(1)
    expect(findPanel().exists()).toBe(true)
    expect(document.activeElement).toBe(findParts()[1].element)
    // The focus moves on between the parts without closing the panel:
    await focusPart(0)
    expect(findPanel().exists()).toBe(true)
  })

  it('closes the time panel on Escape in a part, and opens it on a click', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    await focusPart(0)
    await findParts()[0].trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(findPanel().exists()).toBe(false)
    expect(document.activeElement).toBe(findParts()[0].element)
    await findParts()[0].trigger('click')
    await flushPromises()
    expect(findPanel().exists()).toBe(true)
  })

  it('leaves Escape to others, such as dialogs, once the time panel is closed', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    await focusPart(0)
    // What the elements around the field see of the key:
    const handled: boolean[] = []
    wrapper!.element.addEventListener('keydown', (event: Event) => {
      handled.push(event.defaultPrevented)
    })
    await findParts()[0].trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(findPanel().exists()).toBe(false)
    await findParts()[0].trigger('keydown', { key: 'Escape' })
    expect(handled).toEqual([true, false])
  })

  it('closes the time panel on clicks outside of the field', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    await focusPart(0)
    document.body.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true })
    )
    await flushPromises()
    expect(findPanel().exists()).toBe(false)
  })

  it('shows the parts of the time in the panel, and sets picked ones', async () => {
    mountTimeInput({
      props: { modelValue: new Time(9, 15, 30), granularity: 'second' }
    })
    await focusPart(0)
    const columns = findPanel().findAll('[role="listbox"]')
    expect(columns).toHaveLength(3)
    await columns[0].findAll('li')[17].trigger('click')
    expect(wrapper!.emitted('update:modelValue')).toEqual([
      [new Time(17, 15, 30)]
    ])
  })

  it('shows the start of its parts again once the focus leaves', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    const segments = wrapper!.find('.dito-date-segments').element
    await focusPart(1)
    segments.scrollLeft = 40
    // The focus moving on between the parts keeps the position:
    await focusPart(0)
    expect(segments.scrollLeft).toBe(40)
    ;(document.activeElement as HTMLElement).blur()
    expect(segments.scrollLeft).toBe(0)
  })

  it('focuses the part that was picked in the panel', async () => {
    mountTimeInput({ props: { modelValue: new Time(9, 15) } })
    await focusPart(0)
    await findPanel().findAll('[aria-label="Minute"] li')[45].trigger('click')
    expect(document.activeElement).toBe(findParts()[1].element)
    expect(findPanel().exists()).toBe(true)
  })

  it('starts from `defaultPlaceholder` without a value', async () => {
    mountTimeInput({
      props: { defaultPlaceholder: new CalendarDateTime(2026, 5, 14) }
    })
    await focusPart(0)
    await findPanel().findAll('[aria-label="Minute"] li')[45].trigger('click')
    expect(wrapper!.emitted('update:modelValue')).toEqual([
      [new CalendarDateTime(2026, 5, 14, 0, 45)]
    ])
  })

  it.each(['readonly', 'disabled'])(
    `doesn't open the time panel of %s fields`,
    async state => {
      mountTimeInput({ props: { [state]: true } })
      expect(
        wrapper!.find('button[aria-label="Choose time"]').attributes('disabled')
      ).toBeDefined()
      const part = findParts()[0]
      part.element.focus()
      await part.trigger('click')
      await flushPromises()
      expect(findPanel().exists()).toBe(false)
    }
  )

  it('shows `suffix` after its button', () => {
    mountTimeInput({ slots: { suffix: '<button title="Clear"></button>' } })
    expect(
      wrapper!.findAll('button').map(button => button.attributes('title'))
    ).toEqual([undefined, 'Clear'])
  })
})
