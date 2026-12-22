import type { Locator } from '@playwright/test'
import { test, expect } from '../fixtures.js'
import { Widget } from '../models/Widget.js'
import { DitoForm, DitoListView } from '../../../utils/pages.js'

test.describe('layout', () => {
  test('opens the default tab', async ({ page, url }) => {
    const list = new DitoListView(page, url, 'Widget')
    await list.navigate('/widgets')
    await list.list.create()
    await expect(page.getByLabel('Name', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Notes', { exact: true })).toBeHidden()
  })

  test('creates records with fields from all tabs and panels', async ({
    page,
    url
  }) => {
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.create()
    await form.fill('Name', 'Widget A')
    await form.select('Size', 'Large')
    await form.selectTab('Details')
    await form.fill('Notes', 'Some notes')
    // Nested sections default to an empty object, so they can be filled in
    // when creating records.
    await form.fill('Color', 'red')
    await form.create()
    const widget = await Widget.query().findOne({ name: 'Widget A' })
    expect(widget).toMatchObject({
      notes: 'Some notes',
      settings: { color: 'red' },
      size: 'Large'
    })
  })

  test('shows stored values in tabs and panels', async ({ page, url }) => {
    await Widget.query().insert({
      name: 'Widget A',
      notes: 'Stored notes',
      settings: { color: 'blue' },
      size: 'Small'
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await expect(form.getField('Name')).toHaveValue('Widget A')
    await expect(form.getField('Size')).toHaveValue('Small')
    await form.selectTab('Details')
    await expect(form.getField('Notes')).toHaveValue('Stored notes')
    await expect(form.getField('Color')).toHaveValue('blue')
  })

  test('toggles sections on a click after their label', async ({
    page,
    url
  }) => {
    await Widget.query().insert({ name: 'Widget A', settings: {} })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    const label = page.getByRole('button', { name: 'Settings', exact: true })
    const box = (await label.boundingBox())!
    const text = (await label.getByText('Settings').boundingBox())!
    // Click the empty space at the end of the label, well after its text:
    const x = box.width - 2
    expect(box.x + x).toBeGreaterThan(text.x + text.width + 100)
    await label.click({ position: { x, y: box.height / 2 } })
    await expect(form.getField('Color')).toBeHidden()
    await label.click({ position: { x, y: box.height / 2 } })
    await expect(form.getField('Color')).toBeVisible()
  })

  test('releases the height of sections opened by a busy browser', async ({
    page,
    url
  }) => {
    await Widget.query().insert({ name: 'Widget A', settings: {} })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    const label = page.getByRole('button', { name: 'Settings', exact: true })
    await label.click()
    await expect(form.getField('Color')).toBeHidden()
    // End transitions at once, as e2e tests of apps do, and run timeouts after
    // the next frames, as a busy browser does, so that the transition ends
    // before its height is measured. The browser's scheduling can't be reached
    // otherwise, so the page delays its own timeouts and counts them:
    await page.addStyleTag({
      content: `*, ::before, ::after {
        transition-duration: 0s !important;
        animation-duration: 0s !important;
      }`
    })
    await page.evaluate(() => {
      const { setTimeout } = window
      const counter = window as { pendingTimeouts?: number }
      counter.pendingTimeouts = 0
      window.setTimeout = ((callback: () => void, delay = 0) => {
        counter.pendingTimeouts!++
        return setTimeout(
          () => {
            counter.pendingTimeouts!--
            callback()
          },
          Math.max(delay, 100)
        )
      }) as typeof window.setTimeout
    })
    await label.click()
    await expect(form.getField('Color')).toBeVisible()
    const content = page
      .locator('.dito-schema-content')
      .filter({ has: form.getField('Color') })
      .last()
    // Once the transition and all delayed timeouts are done:
    await expect(content).not.toContainClass('dito-height-enter-active')
    await page.waitForFunction(
      () => (window as { pendingTimeouts?: number }).pendingTimeouts === 0
    )
    expect(await content.evaluate(element => element.style.height)).toBe('')
  })

  test('clips long suffixes of collapsible item labels', async ({
    page,
    url
  }) => {
    await Widget.query().insert({
      name: 'Widget A',
      links: [{ url: `https://example.com/${'long/'.repeat(100)}` }]
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    const links = page.getByRole('region', { name: 'Links' })
    const suffix = links.locator('.dito-affix--ellipsis')
    await expect(suffix).toBeVisible()
    const listBox = (await links.boundingBox())!
    const suffixBox = (await suffix.boundingBox())!
    expect(suffixBox.width).toBeGreaterThan(0)
    expect(suffixBox.x + suffixBox.width).toBeLessThanOrEqual(
      listBox.x + listBox.width
    )
    // The text is longer than the suffix, which clips it with an ellipsis:
    expect(
      await suffix.evaluate(element => ({
        isClipped: element.scrollWidth > element.clientWidth,
        textOverflow: getComputedStyle(element).textOverflow
      }))
    ).toEqual({ isClipped: true, textOverflow: 'ellipsis' })
  })

  test('lets the pointer through tooltips to what they cover', async ({
    page,
    url
  }) => {
    await Widget.query().insert({
      name: 'Widget A',
      links: [{ url: 'https://example.com/' }]
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    await page.locator('[data-tooltip]').hover()
    // Also while the tooltip waits to show, the pointer reaches what's below:
    const tooltip = page.locator('.dito-tooltip')
    await expect(tooltip).toBeAttached()
    expect(
      await tooltip.evaluate(element => {
        const { x, y, width, height } = element.getBoundingClientRect()
        const hit = document.elementFromPoint(x + width / 2, y + height / 2)
        return element.contains(hit)
      })
    ).toBe(false)
  })

  test('toggles all items of lists by their label', async ({ page, url }) => {
    await Widget.query().insert({
      name: 'Widget A',
      links: [{ url: 'https://example.com' }]
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    const label = page.locator('.dito-label').filter({ hasText: /^Links$/ })
    const toggle = label.getByRole('button', {
      name: /^(Collapse|Expand) All$/
    })
    await label.getByText('Links', { exact: true }).click()
    await expect(form.getField('URL')).toBeHidden()
    await expect(toggle).toHaveAccessibleName('Expand All')
    // The clipboard in the row of the label doesn't toggle:
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await label.getByTitle('Copy Data').click()
    await expect(form.getField('URL')).toBeHidden()
    // The focus ring encloses the chevron and the text:
    await page.keyboard.press('Shift')
    await toggle.focus()
    const ring = await toggle.evaluate(element => {
      const { outlineStyle } = getComputedStyle(element, '::before')
      const { left, right } = element.getBoundingClientRect()
      return { outlineStyle, left, right }
    })
    expect(ring.outlineStyle).toBe('solid')
    for (const part of [
      label.locator('.dito-chevron'),
      label.getByText('Links', { exact: true })
    ]) {
      const box = (await part.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(ring.left)
      expect(box.x + box.width).toBeLessThanOrEqual(ring.right)
    }
    await page.keyboard.press('Enter')
    await expect(form.getField('URL')).toBeVisible()
  })

  test('keeps long labels inside their containers', async ({ page, url }) => {
    await Widget.query().insert({
      name: 'Widget A',
      links: [{ url: 'https://example.com', parts: [{ name: 'Part' }] }]
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    await expect(form.getField('Part Name')).toBeVisible()
    const links = page.getByRole('region', { name: 'Links' })
    const listBox = (await links.boundingBox())!
    const tableBox = (await links.locator('.dito-table').first().boundingBox())!
    expect(tableBox.width).toBe(listBox.width)
    const overflows = await page.evaluate(() =>
      [...document.querySelectorAll('.dito-label__inner')]
        .filter(inner => {
          const container = inner.closest('.dito-container')!
          return (
            inner.getBoundingClientRect().right >
            container.getBoundingClientRect().right
          )
        })
        .map(inner => inner.textContent)
    )
    expect(overflows).toEqual([])
  })

  test('keeps long file names of uploads inside their lists', async ({
    page,
    url
  }) => {
    await Widget.query().insert({
      name: 'Widget A',
      links: [
        {
          url: 'https://example.com',
          image: {
            // Names without break opportunities, as of encoded URLs:
            name: `${'x'.repeat(300)}.svg`,
            type: 'image/svg+xml',
            size: 100,
            url: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
          }
        }
      ]
    })
    const list = new DitoListView(page, url, 'Widget')
    const form = new DitoForm(page)
    await list.navigate('/widgets')
    await list.list.edit('Widget A')
    await form.selectTab('Details')
    const links = page.getByRole('region', { name: 'Links' })
    await expect(links.locator('.dito-upload-file')).toBeVisible()
    const listBox = (await links.boundingBox())!
    const tableBox = (await links.locator('.dito-table').first().boundingBox())!
    expect(tableBox.width).toBe(listBox.width)
  })

  test('aligns panes in layouts with the fields next to them', async ({
    page,
    url
  }) => {
    await page.goto(`${url}/admin/names`)
    const getBox = async (locator: Locator) => (await locator.boundingBox())!
    const getContainer = (label: string) =>
      page
        .locator('.dito-container')
        .filter({ has: page.getByLabel(label, { exact: true }) })
        .last()
    const title = await getBox(getContainer('Title'))
    const first = await getBox(getContainer('First'))
    const last = await getBox(getContainer('Last'))
    const row = await getBox(
      page.locator('.dito-section .dito-pane:not(.dito-pane--layout)')
    )
    // The pane fills the rest of the row, with its components spaced like the
    // fields next to it. Allow for subpixel rounding of widths in percent:
    expect(first.x).toBeCloseTo(title.x + title.width, 1)
    expect(first.y).toBeCloseTo(title.y, 1)
    expect(last.x).toBeCloseTo(first.x + first.width, 1)
    expect(last.y).toBeCloseTo(first.y, 1)
    expect(last.x + last.width).toBeCloseTo(row.x + row.width, 1)
  })

  test('places multiselects of half the width side by side', async ({
    page,
    url
  }) => {
    await page.goto(`${url}/admin/widgets`)
    const material = (await page.getByPlaceholder('Material').boundingBox())!
    const finish = (await page.getByPlaceholder('Finish').boundingBox())!
    expect(finish.y).toBe(material.y)
    expect(finish.x).toBeGreaterThan(material.x + material.width)
  })
})
