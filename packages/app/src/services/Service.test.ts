import { vi } from 'vitest'
import { Application } from '../app/Application.ts'
import { Service, type Services } from './Service.ts'
import type { PlainObject } from '../types.ts'

class BookCatalogService extends Service<{
  initialBooks?: { title: string }[]
}> {
  books: { title: string }[] = []

  async initialize() {
    this.books.push(...(this.config!.initialBooks ?? []))
  }

  findBook(title: string) {
    return this.books.find(book => book.title === title) || null
  }
}

function createApp({
  services,
  config
}: { services?: Services; config?: PlainObject } = {}) {
  return new Application({
    config: {
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      ...config
    },
    services
  })
}

describe('Service', () => {
  describe('constructor()', () => {
    it('derives a camel-cased name from the class name', () => {
      const service = new BookCatalogService(createApp())
      expect(service.name).toBe('bookCatalog')
      expect(service.config).toBe(null)
      expect(service.isInitialized).toBe(false)
    })

    it('keeps class names without a `Service` suffix', () => {
      class Mailer extends Service {}
      expect(new Mailer(createApp()).name).toBe('mailer')
    })

    it('prefers the passed name over the class name', () => {
      const app = createApp()
      expect(new BookCatalogService(app, 'LibraryIndexService').name).toBe(
        'libraryIndex'
      )
      expect(new BookCatalogService(app, 'search-index').name).toBe(
        'searchIndex'
      )
    })

    it('allows overriding the name with a class field', () => {
      class LoanService extends Service {
        name = 'loans'
      }
      expect(new LoanService(createApp()).name).toBe('loans')
    })

    it('stores a passed config, e.g. for tests', async () => {
      const config = { initialBooks: [{ title: 'Emma' }] }
      const service = new BookCatalogService(createApp(), 'catalog', config)
      expect(service.config).toBe(config)
      await service.initialize()
      expect(service.findBook('Emma')).toEqual({ title: 'Emma' })
    })
  })

  describe('configure()', () => {
    it('stores the config', () => {
      const service = new BookCatalogService(createApp())
      const config = { initialBooks: [] }
      service.configure(config)
      expect(service.config).toBe(config)
    })
  })

  it('provides default no-op lifecycle methods', async () => {
    const service = new Service(createApp())
    await expect(service.initialize()).resolves.toBeUndefined()
    await expect(service.start()).resolves.toBeUndefined()
    await expect(service.stop()).resolves.toBeUndefined()
  })

  describe('logger', () => {
    it('creates a child logger named after the hyphenated service name', () => {
      const app = createApp()
      const child = vi.spyOn(app.logger, 'child')
      const { logger } = new BookCatalogService(app)
      expect(logger).toBe(child.mock.results[0].value)
      expect(child).toHaveBeenCalledWith({ name: 'book-catalog' })
    })

    it('uses the name from the constructor, not later overrides', () => {
      const app = createApp()
      const child = vi.spyOn(app.logger, 'child')
      class LoanService extends Service {
        name = 'loans'
      }
      const { logger } = new LoanService(app)
      expect(logger.bindings()).toMatchObject({ name: 'loan' })
      expect(child).toHaveBeenCalledWith({ name: 'loan' })
    })

    it('derives from the application logger', () => {
      const app = createApp()
      const service = new BookCatalogService(app)
      expect(service.logger.bindings()).toMatchObject({ name: 'book-catalog' })
    })
  })
})

describe('Application services', () => {
  it('instantiates service classes under their configured key', () => {
    const app = createApp({ services: { catalog: BookCatalogService } })
    const service = app.getService('catalog')!
    expect(service).toBeInstanceOf(BookCatalogService)
    expect(service.app).toBe(app)
    expect(app.getService('bookCatalog')).toBe(null)
  })

  it('derives the name from module keys with a `Service` suffix', () => {
    const app = createApp({
      services: { BookCatalogService }
    })
    expect(app.getService('bookCatalog')).toBeInstanceOf(BookCatalogService)
  })

  it('accepts service instances', () => {
    const app = createApp()
    const service = new BookCatalogService(app, 'shelf')
    app.addService(service)
    expect(app.getService('shelf')).toBe(service)
    expect(app.findService(s => s instanceof BookCatalogService)).toBe(service)
    expect(app.findService(() => false)).toBe(null)
  })

  it('rejects invalid services', () => {
    const app = createApp()
    // @ts-expect-error Invalid on purpose.
    expect(() => app.addService({ name: 'fake' })).toThrow('Invalid service')
    // @ts-expect-error Invalid on purpose.
    expect(() => app.addService(class Fake {})).toThrow('Invalid service')
  })

  it('sets up and initializes services with their config', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: {
        services: { catalog: { initialBooks: [{ title: 'Moby Dick' }] } }
      }
    })
    await app.setupServices()
    const service = app.getService('catalog') as BookCatalogService
    expect(service.isInitialized).toBe(true)
    expect(service.findBook('Moby Dick')).toEqual({ title: 'Moby Dick' })
    expect(service.findBook('Ulysses')).toBe(null)
  })

  it('sets the config before calling the hooks', async () => {
    class ShelfService extends Service<{ shelves: number }> {
      declare capacity: number
      declare openShelves: number

      async initialize() {
        this.capacity = (this.config!.shelves ?? 1) * 10
      }

      async start() {
        this.openShelves = this.config!.shelves
      }
    }
    const app = createApp({
      services: { shelf: ShelfService },
      config: { services: { shelf: { shelves: 3 } } }
    })
    await app.setupServices()
    const service = app.getService('shelf') as ShelfService
    expect(service.capacity).toBe(30)
    await app.emit('before:start')
    expect(service.openShelves).toBe(3)
  })

  it('starts and stops services with the application', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: { services: { catalog: {} } }
    })
    const service = app.getService('catalog')!
    const start = vi.spyOn(service, 'start')
    const stop = vi.spyOn(service, 'stop')
    await app.setupServices()
    await app.emit('before:start')
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
    await app.emit('after:stop')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('only initializes services once', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: { services: { catalog: {} } }
    })
    const service = app.getService('catalog')!
    const initialize = vi.spyOn(service, 'initialize')
    await app.setupServices()
    await app.setupServices()
    expect(initialize).toHaveBeenCalledTimes(1)
  })

  it('removes services that are configured as `false`', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: { services: { catalog: false } }
    })
    await app.setupServices()
    expect(app.getService('catalog')).toBe(null)
  })

  it('sets up services that are configured as `true` with their defaults', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: { services: { catalog: true } }
    })
    await app.setupServices()
    const service = app.getService('catalog')!
    expect(service.isInitialized).toBe(true)
    expect(service.config).toEqual({})
  })

  it('throws when the configuration of a service is missing', async () => {
    const app = createApp({
      services: { catalog: BookCatalogService },
      config: { services: {} }
    })
    await expect(app.setupServices()).rejects.toThrow(
      `Configuration missing for service 'catalog'`
    )
  })
})
