import { vi } from 'vitest'
import { html } from '@ditojs/utils'
import { flushPromises } from '@vue/test-utils'
import { mountAdmin } from '../test/mount.js'

function findNotifications() {
  return [...document.querySelectorAll('.dito-notification')]
}

function pressEscape(element) {
  element.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true
    })
  )
}

async function mountNotifications(api) {
  const admin = await mountAdmin({
    views: { books: { type: 'view', label: 'Books', fields: {} } },
    api
  })
  return admin.root.$refs.notifications
}

describe('DitoNotifications', () => {
  beforeEach(() => {
    // Notifications are logged too:
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('escapes the title and the paragraphs of `text`', async () => {
    const notifications = await mountNotifications()
    notifications.notify({
      title: '<i>Saved</i>',
      text: ['<img src="x" onerror="alert(1)">', 'Tom & Jerry']
    })
    await flushPromises()
    const [notification] = findNotifications()
    expect(notification.querySelector('img, i')).toBe(null)
    expect(
      notification.querySelector('.dito-notification__title').textContent
    ).toBe(
      '<i>Saved</i>'
    )
    expect(
      [...notification.querySelectorAll('p')].map(p => p.textContent)
    ).toEqual(['<img src="x" onerror="alert(1)">', 'Tom & Jerry'])
  })

  it('renders `html` paragraphs of `text` as HTML', async () => {
    const notifications = await mountNotifications()
    notifications.notify({
      type: 'error',
      text: [html`<b>${'Emma'}</b> was saved.`, 'Line\nbreak']
    })
    await flushPromises()
    const [notification] = findNotifications()
    expect(notification.querySelector('p b').textContent).toBe('Emma')
    expect(notification.querySelectorAll('p')[1].innerHTML).toBe(
      'Line<br>break'
    )
    // Logged as text:
    expect(console.error).toHaveBeenCalledWith('Emma was saved.\nLine\nbreak')
  })

  it(`doesn't add line breaks to the markup of \`html\``, async () => {
    const notifications = await mountNotifications()
    notifications.notify({
      text: html`<ul>
        <li>${'Emma'}</li>
        <li>Tom</li>
      </ul>`
    })
    await flushPromises()
    const [notification] = findNotifications()
    expect(notification.querySelector('br')).toBe(null)
    expect(
      [...notification.querySelectorAll('li')].map(li => li.textContent)
    ).toEqual(['Emma', 'Tom'])
  })

  it('warns when `text` seems to contain HTML markup', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: '<a href="/books/1">Book created</a>' })
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(console.warn.mock.calls[0][0]).toMatch('Use the `html` template')
  })

  it("doesn't warn about plain text or `html`", async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: ['Sorted by price < 10', 'Tom & Jerry'] })
    notifications.notify({ text: html`<b>Saved</b>` })
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('skips empty paragraphs', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: ['Saved.', false, null] })
    notifications.notify({ text: [html`<b>Saved.</b>`, false] })
    await flushPromises()
    expect(
      findNotifications().map(notification =>
        [...notification.querySelectorAll('p')].map(p => p.textContent)
      )
    ).toEqual([['Saved.'], ['Saved.']])
  })

  it('shows notifications in a polite live region', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: 'Saved' })
    await flushPromises()
    expect(
      findNotifications()[0].closest('[aria-live]').getAttribute('aria-live')
    ).toBe('polite')
  })

  it('closes all notifications', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: 'One' })
    notifications.notify({ text: 'Two' })
    await flushPromises()
    expect(findNotifications()).toHaveLength(2)
    notifications.destroyAll()
    await flushPromises()
    await vi.waitFor(() => expect(findNotifications()).toHaveLength(0))
  })

  it('closes notifications on Escape only when they have the focus', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ text: 'Saved' })
    await flushPromises()
    pressEscape(document.body)
    await flushPromises()
    expect(findNotifications()[0].dataset.state).toBe('open')
    pressEscape(findNotifications()[0])
    await vi.waitFor(() => expect(findNotifications()).toHaveLength(0))
  })

  it('stays open on Escape keys that close dialogs', async () => {
    const admin = await mountAdmin({ views: {} })
    admin.root.$refs.notifications.notify({ text: 'Saved' })
    const promise = admin.context.showDialog({
      fields: { title: { type: 'text' } },
      buttons: { cancel: {} }
    })
    await flushPromises()
    pressEscape(document.querySelector('.dito-dialog input'))
    expect(await promise).toBe(undefined)
    await flushPromises()
    expect(findNotifications()[0].dataset.state).toBe('open')
  })

  it('titles and logs notifications of unknown types as errors', async () => {
    const notifications = await mountNotifications()
    notifications.notify({ type: 'reminder', text: 'Return Emma' })
    await flushPromises()
    const [notification] = findNotifications()
    expect(
      notification.querySelector('.dito-notification__title').textContent
    ).toBe(
      'Notification'
    )
    expect(console.error).toHaveBeenCalledWith('Return Emma')
  })

  it('logs the error of error notifications', async () => {
    const notifications = await mountNotifications()
    const error = new Error('Timeout')
    notifications.notify({ type: 'error', text: 'Not saved', error })
    expect(console.error).toHaveBeenCalledWith('Not saved', error)
  })

  it('only logs with `api.notifications: false`', async () => {
    const notifications = await mountNotifications({ notifications: false })
    notifications.notify({ type: 'warning', text: 'Low stock' })
    await flushPromises()
    expect(console.warn).toHaveBeenCalledWith('Low stock')
    expect(findNotifications()).toHaveLength(0)
  })

  it('keeps notifications with a `duration` of 0 open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const notifications = await mountNotifications()
      notifications.notify({ text: 'Sticky', duration: 0 })
      notifications.notify({ text: 'Brief', duration: 100 })
      await flushPromises()
      expect(findNotifications()).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(5000)
      await vi.waitFor(() =>
        expect(
          findNotifications().map(notification => notification.textContent)
        ).toEqual([expect.stringContaining('Sticky')])
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
