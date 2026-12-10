import { vi } from 'vitest'
import { html } from '@ditojs/utils'
import { mountSchema, openInfo } from '../test/mount.ts'
import DitoLabel from './DitoLabel.vue'
import DitoAffixes from './DitoAffixes.vue'
import type { Data, Schema } from '../utils/types.ts'

async function mountLabel(label: Schema['label'], data: Data = {}) {
  const { findContainer } = await mountSchema({
    schema: { fields: { title: { type: 'text', label } } },
    data
  })
  return findContainer('title').find('.dito-label')
}

describe('DitoLabel', () => {
  it('shows text labels as text', async () => {
    const label = await mountLabel('Tom & Jerry <b>')
    expect(label.find('label').text()).toBe('Tom & Jerry <b>')
    expect(label.find('b').exists()).toBe(false)
  })

  it('renders the HTML of `html` labels', async () => {
    const label = await mountLabel(html`<b>Title</b> &amp; ${'<more>'}`)
    expect(label.find('label b').text()).toBe('Title')
    expect(label.find('label').text()).toBe('Title & <more>')
  })

  it('renders the HTML of `html` labels with affixes', async () => {
    const label = await mountLabel({ text: html`<b>Q</b>`, prefix: '1.' })
    expect(label.find('label b').text()).toBe('Q')
    expect(label.find('.dito-affix').text()).toBe('1.')
  })

  it('shows info as text with its line breaks, and `html` info as HTML', async () => {
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          title: { type: 'text', info: 'Q & <b>A</b>\nOr B' },
          author: { type: 'text', info: html`<b>${'Q & A'}</b>` }
        }
      }
    })
    const getInfo = async (name: string) =>
      (await openInfo(findContainer(name))).innerHTML
    expect(await getInfo('title')).toBe('Q &amp; &lt;b&gt;A&lt;/b&gt;\nOr B')
    expect(await getInfo('author')).toBe('<b>Q &amp; A</b>')
  })

  it('places the info of collapsible labels outside of their toggle', async () => {
    const onToggle = vi.fn()
    const { findContainer } = await mountSchema({
      schema: {
        fields: {
          details: {
            type: 'section',
            label: 'Details',
            info: 'More about the book',
            collapsible: true,
            onToggle,
            fields: { title: { type: 'text' } }
          }
        }
      }
    })
    const label = findContainer('details').find(
      '.dito-schema-header .dito-label'
    )
    expect(label.find('button .dito-info').exists()).toBe(false)
    expect(label.find('.dito-info').attributes('aria-label')).toBe(
      'Info: Details'
    )
    expect((await openInfo(label)).textContent).toBe('More about the book')
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('shows the text of labels with affixes as text', async () => {
    const label = await mountLabel({ text: 'Q & <b>A</b>', prefix: '1.' })
    expect(label.find('label').text()).toBe('Q & <b>A</b>')
    expect(label.find('.dito-affix').text()).toBe('1.')
  })

  it('shows the values of label components as text', async () => {
    const { findContainer } = await mountSchema({
      schema: { fields: { note: { type: 'label' } } },
      data: { note: 'Draft & <b>proof</b>' }
    })
    const label = findContainer('note').find('.dito-label')
    expect(label.text()).toBe('Draft & <b>proof</b>')
    expect(label.find('b').exists()).toBe(false)
  })

  it('only mounts the affixes that labels have', async () => {
    const { wrapper } = await mountSchema({
      schema: {
        fields: {
          title: { type: 'text', label: 'Title' },
          chapter: { type: 'text', label: { text: 'Chapter', prefix: '1.' } }
        }
      }
    })
    expect(
      wrapper
        .findAllComponents(DitoLabel)
        .flatMap(label => label.findAllComponents(DitoAffixes))
        .map(affixes => affixes.props('position'))
    ).toEqual(['prefix'])
  })
})
