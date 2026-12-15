import type { AddressInfo } from 'net'
import { Application } from '../app/Application.ts'
import { Controller } from '../controllers/index.ts'
import { createTestKnex } from '../../../../tests/utils/test-knex.ts'
import type { Context } from '../types.ts'

describe('setupRequestStorage()', { timeout: 30_000 }, () => {
  it('exposes the current transaction and logger of the request', async () => {
    const expected: unknown[][] = []
    const seen: unknown[][] = []

    function compare(ctx: Context) {
      const { transaction, logger } = ctx.app.requestStorage.getStore()!
      expected.push([ctx.transaction, ctx.logger])
      seen.push([transaction, logger])
    }

    class Books extends Controller {
      transacted = true

      actions = {
        'get index': (ctx: Context) => {
          compare(ctx)
          return null
        }
      }
    }

    const app = new Application({
      config: {
        app: { normalizePaths: true },
        log: { silent: true },
        logger: { prettyPrint: false, level: 'silent' },
        server: { host: '127.0.0.1', port: 0 },
        knex: createTestKnex()
      },
      // Runs before the transaction starts and the logger is replaced:
      middleware: (ctx, next) => {
        compare(ctx as Context)
        return next()
      },
      controllers: { Books }
    })
    await app.start()
    try {
      const { port } = app.server!.address() as AddressInfo
      const response = await fetch(`http://127.0.0.1:${port}/books/index`)
      expect(response.ok).toBe(true)
    } finally {
      await app.stop()
      await app.knex.destroy()
    }
    const [[transaction1, logger1], [transaction2, logger2]] = seen
    expect(transaction1).toBe(expected[0][0])
    expect(logger1).toBe(expected[0][1])
    // The store reflects later changes of the context.
    expect(transaction2).toBe(expected[1][0])
    expect(logger2).toBe(expected[1][1])
    expect(transaction1).toBeUndefined()
    expect(transaction2).toBeDefined()
    expect(logger2).not.toBe(logger1)
    expect(app.requestStorage.getStore()).toBeUndefined()
  })
})
