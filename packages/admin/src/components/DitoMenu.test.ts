import { flushPromises } from '@vue/test-utils'
import { mountAdmin, isForm, type Admin } from '../test/mount.ts'
import type { View } from '../schema/index.ts'

describe('DitoMenu', () => {
  const views: Record<string, View> = {
    'books': { type: 'view', label: 'Books', fields: {} },
    'books-archive': {
      type: 'view',
      label: 'Archive',
      fields: {}
    }
  }

  const getActiveLabels = (admin: Admin) =>
    admin.wrapper
      .findAll('.dito-menu__link--active')
      .map(link => link.text())

  it('marks the item of the current view as active', async () => {
    const admin = await mountAdmin({ views })
    await admin.navigate('/books')
    expect(getActiveLabels(admin)).toEqual(['Books'])
  })

  it(`doesn't mark items that only share a prefix as active`, async () => {
    const admin = await mountAdmin({ views })
    await admin.navigate('/books-archive')
    expect(getActiveLabels(admin)).toEqual(['Archive'])
  })

  it(`doesn't render items for hidden views`, async () => {
    const admin = await mountAdmin({
      views: {
        ...views,
        hidden: { type: 'view', label: 'Hidden', if: false, fields: {} }
      }
    })
    await admin.navigate('/books')
    const items = admin.wrapper.findAll('.dito-menu__item')
    expect(items.map(item => item.text())).toEqual(['Books', 'Archive'])
  })

  it('hides groups by their `if`, and blocks the URLs of their views', async () => {
    const openAuthors = async (isShown: boolean) => {
      const admin = await mountAdmin({
        views: {
          ...views,
          catalog: {
            type: 'menu',
            label: 'Catalog',
            path: 'shop',
            if: isShown,
            items: { authors: { type: 'view', label: 'Authors', fields: {} } }
          }
        }
      })
      await admin.navigate('/shop/authors')
      return {
        path: admin.router.currentRoute.value.path,
        labels: admin.wrapper
          .findAll('.dito-menu > .dito-menu__item > .dito-menu__link')
          .map(link => link.text())
      }
    }
    expect(await openAuthors(true)).toEqual({
      path: '/shop/authors',
      labels: ['Books', 'Archive', 'Catalog', 'Authors']
    })
    expect(await openAuthors(false)).toEqual({
      path: '/',
      labels: ['Books', 'Archive']
    })
  })
})

describe('DitoMenu links', () => {
  const views: Record<string, View> = {
    books: { type: 'view', label: 'Books', fields: {} },
    catalog: {
      type: 'menu',
      label: 'Catalog',
      items: {
        authors: { type: 'view', label: 'Authors', fields: {} },
        series: { type: 'view', label: 'Series', fields: {} }
      }
    }
  }

  // Dispatches a click on the menu link with `label`, like the browser does,
  // and returns whether the default action was prevented.
  async function clickLink(
    admin: Admin,
    label: string,
    options: MouseEventInit = {}
  ) {
    const link = admin.wrapper
      .findAll('.dito-menu__link')
      .find(link => link.text() === label)
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ...options
    })
    link!.element.dispatchEvent(event)
    await flushPromises()
    return event.defaultPrevented
  }

  it('opens the forms of objects that are the component of views', async () => {
    const admin = await mountAdmin({
      views: {
        ...views,
        generator: {
          type: 'view',
          label: 'Generator',
          field: {
            type: 'object',
            resource: { path: 'generator' },
            form: { type: 'form', fields: { name: { type: 'text' } } }
          }
        }
      },
      request: () => ({ data: {} })
    })
    await admin.navigate('/books')
    expect(await clickLink(admin, 'Generator')).toBe(true)
    expect(admin.router.currentRoute.value.path).toBe('/generator')
    expect(admin.getRouteComponent(isForm)).toBeTruthy()
  })

  it('links menus to their first item', async () => {
    const admin = await mountAdmin({ views })
    await admin.navigate('/books')
    const link = admin.wrapper
      .findAll('.dito-menu__link')
      .find(link => link.text() === 'Catalog')
    expect(link!.attributes('href')).toBe('/catalog/authors')
  })

  it('navigates on click', async () => {
    const admin = await mountAdmin({ views })
    await admin.navigate('/books')
    expect(await clickLink(admin, 'Catalog')).toBe(true)
    expect(admin.router.currentRoute.value.path).toBe('/catalog/authors')
  })

  it('leaves modifier-clicks to the browser', async () => {
    const admin = await mountAdmin({ views })
    await admin.navigate('/books')
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
      expect(await clickLink(admin, 'Series', { [modifier]: true })).toBe(
        false
      )
    }
    expect(admin.router.currentRoute.value.path).toBe('/books')
  })
})
