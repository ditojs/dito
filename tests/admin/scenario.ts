import { vi, type MockInstance } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { DetachedWindowAPI } from 'happy-dom'
import { TOTP } from 'otpauth'
import {
  enterValue,
  type Admin
} from '../../packages/admin/src/test/mount.ts'
import type { Model } from '@ditojs/objection'
import { createTestApp, serveTestApp } from '../utils/app.ts'
import { createTestDatabase } from '../utils/database.ts'
import { scenario } from '../e2e/passkeys/app.ts'

// Starts the app of the passkeys scenario for the tests of a file, and resets
// its data before each test, which also ends the sessions. Returns the `app`,
// `getUrl()`, as the URL is only known once the app runs, and helpers that
// prepare the user `ada` through the app's API at `/api`, with the session
// cookie that the admin uses too. The admin is mounted by the tests.
export function startPasskeysApp() {
  const {
    models,
    users,
    controllers,
    setup,
    beforeEach: seed
  } = scenario
  // Hono serves the requests:
  const app = createTestApp({ models })
  let url: string
  let close: () => Promise<void>

  beforeAll(async () => {
    const createdUsers = users()
    await createTestDatabase(app)
    await setup(app)
    const served = await serveTestApp(app, {
      users: () => createdUsers,
      controllers
    })
    close = served.close
    // Passkeys need a secure context, which `localhost` is:
    url = served.url.replace('//127.0.0.1:', '//localhost:')
  })

  afterAll(async () => {
    await close()
    await app.adapter.knex.destroy()
  })

  beforeEach(async () => {
    for (const modelClass of Object.values<typeof Model>(models).reverse()) {
      await modelClass.query().delete()
    }
    await seed()
  })

  const post = async (path: string, data = {}) => {
    // Requests from the server's origin keep its session cookie:
    const { happyDOM } = window as typeof window & {
      happyDOM: DetachedWindowAPI
    }
    happyDOM.setURL(url)
    const response = await fetch(`/api/users/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
    // Actions without a result respond without content:
    const text = await response.text()
    const result = text ? JSON.parse(text) : null
    if (!response.ok) {
      throw new Error(result.message)
    }
    return result
  }

  return {
    app,
    getUrl: () => url,
    post,

    logIn: () => post('login', { username: 'ada', password: 'secret' }),

    // Sets up TOTP for the logged-in user, confirmed with the code of the
    // previous period, so the current one still logs in. Returns the `totp`
    // that generates the codes, and the `backupCodes`:
    async setUpTotp() {
      const { secret } = await post('totp')
      const totp = new TOTP({ secret })
      const confirm = () =>
        post('totp-confirm', {
          code: totp.generate({ timestamp: Date.now() - totp.period * 1000 })
        })
      // A period that rolls over meanwhile expires the code, so we try again:
      const { backupCodes } = await confirm().catch(confirm)
      return { totp, backupCodes }
    }
  }
}

// Generous for slow CI runners, as the code dialogs alone stay a second, see
// `settings.minDuration`:
export const waitOptions = { timeout: 10_000 }

// The dialog on top, as the ones that leave keep their element meanwhile:
export const getDialog = (admin: Admin) =>
  admin.wrapper
    .findAll('.dito-dialog:not(.dito-dialog-leave-active)')
    .at(-1)

// Waits for the dialog with the button `text` on top:
export const waitForDialog = (admin: Admin, text: string) =>
  vi.waitFor(() => {
    const dialog = getDialog(admin)
    expect(dialog?.findAll('button').map(button => button.text())).toContain(
      text
    )
    return dialog!
  }, waitOptions)

// Waits for the dialog with the button `text` on top, enters `values` and
// clicks the button:
export async function answerDialog(
  admin: Admin,
  text: string,
  values: Record<string, string> = {}
) {
  const dialog = await waitForDialog(admin, text)
  for (const [name, value] of Object.entries(values)) {
    await enterValue(
      dialog.find<HTMLInputElement>(`input[name="${name}"]`),
      value
    )
  }
  await dialog
    .findAll('button')
    .find(button => button.text() === text)!
    .trigger('click')
  await flushPromises()
  return dialog
}

export const waitForNotification = (notify: MockInstance, expected: object) =>
  vi.waitFor(
    () =>
      expect(notify).toHaveBeenCalledWith(expect.objectContaining(expected)),
    waitOptions
  )
