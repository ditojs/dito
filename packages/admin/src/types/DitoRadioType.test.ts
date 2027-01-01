import type { DOMWrapper } from '@vue/test-utils'
import {
  mountSchema,
  mountForm,
  mountAdminWithGenresView
} from '../test/mount.ts'

const genres = [
  { value: 'fiction', label: 'Fiction' },
  { value: 'poetry', label: 'Poetry' },
  { value: 'drama', label: 'Drama' }
]

const books = [
  { value: 'emma', label: 'Emma', shelf: 'Classics' },
  { value: 'dune', label: 'Dune', shelf: 'Sci-Fi' },
  { value: 'persuasion', label: 'Persuasion', shelf: 'Classics' }
]

function getRadioButtons(field: DOMWrapper<Element>) {
  return field.findAll<HTMLInputElement>('input[type="radio"]')
}

describe('DitoRadioType', () => {
  it('renders a radio button per option and selects the value', async () => {
    const { findField, data } = await mountSchema({
      schema: {
        fields: {
          genre: { type: 'radio', options: genres, layout: 'horizontal' }
        }
      },
      data: { genre: 'poetry' }
    })
    const field = findField('genre')
    expect(field.classes()).toContain('dito-layout--horizontal')
    const radios = getRadioButtons(field)
    expect(field.findAll('label').map(label => label.text())).toEqual([
      'Fiction',
      'Poetry',
      'Drama'
    ])
    expect(radios.map(radio => radio.element.checked)).toEqual([
      false,
      true,
      false
    ])
    await radios[2].setValue(true)
    expect(data.genre).toBe('drama')
  })

  it('sends empty string option values', async () => {
    const { findField, submit } = await mountForm({
      schema: {
        fields: {
          genre: {
            type: 'radio',
            options: [{ label: 'None', value: '' }, ...genres]
          }
        }
      },
      data: { genre: 'drama' },
      request: ({ data }) => ({ data })
    })
    await getRadioButtons(findField('genre'))[0].setValue(true)
    expect(await submit()).toMatchObject({ genre: '' })
  })

  it('focuses the first radio button', async () => {
    const { focusField, findField } = await mountSchema({
      schema: { fields: { genre: { type: 'radio', options: genres } } }
    })
    await focusField('genre')
    expect(document.activeElement).toBe(
      getRadioButtons(findField('genre'))[0].element
    )
  })

  it('lists the options of each group in a fieldset with `options.group`', async () => {
    const { findField, data } = await mountSchema({
      schema: {
        fields: {
          book: {
            type: 'radio',
            options: { data: books, group: 'shelf' }
          }
        }
      },
      data: { book: null }
    })
    const field = findField('book')
    const fieldsets = field.findAll('fieldset')
    expect(
      fieldsets.map(fieldset => fieldset.find('legend').text())
    ).toEqual(['Classics', 'Sci-Fi'])
    expect(
      fieldsets.map(fieldset =>
        fieldset.findAll('label').map(label => label.text())
      )
    ).toEqual([['Emma', 'Persuasion'], ['Dune']])
    await getRadioButtons(field)[1].setValue(true)
    expect(data.book).toBe('persuasion')
  })

  it('groups options by names that objects have as properties', async () => {
    const shelves = ['constructor', '__proto__', 'constructor']
    const { findField } = await mountSchema({
      schema: {
        fields: {
          book: {
            type: 'radio',
            options: {
              data: shelves.map((shelf, value) => ({
                label: `Book ${value}`,
                value,
                shelf
              })),
              group: 'shelf'
            }
          }
        }
      },
      data: { book: null }
    })
    expect(
      findField('book')
        .findAll('fieldset')
        .map(fieldset => [
          fieldset.find('legend').text(),
          fieldset.findAll('label').length
        ])
    ).toEqual([['constructor', 2], ['__proto__', 1]])
  })

  it('links each option to its form in `view` when `editable`', async () => {
    const { admin } = await mountAdminWithGenresView({
      fields: {
        genre: {
          type: 'radio',
          editable: true,
          view: 'genres',
          options: {
            data: [
              { id: 1, name: 'Fiction' },
              { id: 2, name: 'Poetry' }
            ],
            value: 'id',
            label: 'name'
          }
        }
      },
      data: { genre: null }
    })
    const links = admin.wrapper
      .find('.dito-radio-buttons')
      .findAll('.dito-options-edit-buttons a')
    expect(links.map(link => link.attributes('href'))).toEqual([
      '/genres/1',
      '/genres/2'
    ])
  })
})
