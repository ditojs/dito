import type { AddressInfo } from 'net'
import { Application } from '../app/Application.ts'
import { Controller } from '../controllers/index.ts'
import { SessionModel } from '../models/index.ts'
import { createTestKnex } from '../../../../tests/utils/test-knex.ts'
import { createTestDatabase } from '../../../../tests/utils/database.ts'
import type { Context, PlainObject } from '../types.ts'

let insertCount = 0

class ReaderSession extends SessionModel {
  declare value: PlainObject

  static hooks = {
    'before:insert'() {
      insertCount++
    }
  }
}

class Visits extends Controller {
  actions = {
    'get count'(ctx: Context) {
      return countVisit(ctx)
    },

    'get fail'(ctx: Context) {
      countVisit(ctx)
      throw new Error('Shelf collapsed')
    },

    'get logout'(ctx: Context) {
      ctx.session = null
      return 'bye'
    }
  }
}

class TransactedVisits extends Visits {
  transacted = true
}

function countVisit(ctx: Context) {
  ctx.session.visits = (ctx.session.visits || 0) + 1
  return String(ctx.session.visits)
}

async function withServer(session: PlainObject) {
  const app = new Application({
    config: {
      app: { normalizePaths: true, keys: ['library-secret'], session },
      log: { silent: true },
      logger: { prettyPrint: false, level: 'silent' },
      server: { host: '127.0.0.1', port: 0 },
      knex: createTestKnex()
    },
    models: { ReaderSession },
    controllers: { Visits, TransactedVisits }
  })
  const errors: Error[] = []
  app.on('error', (error: Error) => errors.push(error))
  await createTestDatabase(app)
  await app.start()
  const { port } = app.server!.address() as AddressInfo
  let cookie = ''
  const request = async (path = '/visits/count') => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { cookie }
    })
    const setCookie = response.headers.getSetCookie()
    if (setCookie.length > 0) {
      cookie = setCookie.map(entry => entry.split(';')[0]).join('; ')
    }
    return { status: response.status, text: await response.text() }
  }
  const close = async () => {
    await app.stop()
    await app.knex.destroy()
  }
  return { app, request, errors, close }
}

async function getStoredValues() {
  const sessions = await ReaderSession.query()
  return sessions.map(({ value }: ReaderSession) => value)
}

// Booting PGlite can exceed the default timeout under full-suite load.
describe('handleSession()', { timeout: 30_000 }, () => {
  beforeEach(() => {
    insertCount = 0
  })

  it('stores sessions through a model class found by its name', async () => {
    const { request, close } = await withServer({
      modelClass: 'ReaderSession'
    })
    try {
      expect((await request()).text).toBe('1')
      expect((await request()).text).toBe('2')
      expect(await getStoredValues()).toMatchObject([{ visits: 2 }])
      await request('/visits/logout')
      expect(await getStoredValues()).toHaveLength(0)
    } finally {
      await close()
    }
  })

  it('stores sessions through a given model class', async () => {
    const { request, close } = await withServer({ modelClass: ReaderSession })
    try {
      await request()
      expect(await getStoredValues()).toHaveLength(1)
    } finally {
      await close()
    }
  })

  it('starts empty sessions for stored sessions without value', async () => {
    const { app, request, close } = await withServer({
      modelClass: ReaderSession
    })
    try {
      await request()
      await app.knex('ReaderSession').update({ value: null })
      expect((await request()).text).toBe('1')
    } finally {
      await close()
    }
  })

  it('fails requests when the model class cannot be found', async () => {
    const { request, errors, close } = await withServer({
      modelClass: 'MissingSession'
    })
    try {
      expect((await request()).status).toBe(500)
      expect(errors[0].message).toBe(
        `Unable to find model class: 'MissingSession'.`
      )
    } finally {
      await close()
    }
  })

  it('stores sessions in cookies without a model class', async () => {
    const { request, close } = await withServer({})
    try {
      expect((await request()).text).toBe('1')
      expect((await request()).text).toBe('2')
    } finally {
      await close()
    }
  })

  it('commits sessions of failed requests when not transacted', async () => {
    const { request, close } = await withServer({ modelClass: ReaderSession })
    try {
      expect((await request('/visits/fail')).status).toBe(500)
      expect(await getStoredValues()).toMatchObject([{ visits: 1 }])
    } finally {
      await close()
    }
  })

  it('only commits sessions of successful transacted requests', async () => {
    const { request, close } = await withServer({ modelClass: ReaderSession })
    try {
      expect((await request('/transacted-visits/fail')).status).toBe(500)
      expect(await getStoredValues()).toHaveLength(0)
      // The rollback alone would remove the session too:
      expect(insertCount).toBe(0)
      expect((await request('/transacted-visits/count')).text).toBe('1')
      expect(await getStoredValues()).toHaveLength(1)
    } finally {
      await close()
    }
  })

  it(`doesn't commit sessions without \`autoCommit\``, async () => {
    const { request, close } = await withServer({
      modelClass: ReaderSession,
      autoCommit: false
    })
    try {
      expect((await request()).text).toBe('1')
      expect(await getStoredValues()).toHaveLength(0)
    } finally {
      await close()
    }
  })
})
