import * as index from './index.ts'

describe('index', () => {
  it('exports all symbols', () => {
    expect(index).toMatchSnapshot()
  })
})
