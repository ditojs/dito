import type { ShallowRef } from 'vue'
import { startAuthentication } from '@simplewebauthn/browser'
import AdminUser from '../AdminUser.ts'
import {
  createLoginDialog,
  createCodeDialog,
  createPasswordResetDialog,
  createNewPasswordDialog,
  createConfirmAccessDialog,
  createInvalidPasswordNotification,
  isPasskeyPromptCancelled
} from '../dialogs/authentication.ts'
import { alert, confirmDiscard } from './dialogs.ts'
import { getUserResources } from './resource.ts'
import { waitUntilSubmitted } from './RouteContext.ts'
import type { ViewRegistry } from './ViewRegistry.ts'
import type { AdminContext } from './AdminContext.ts'
import type { Api } from './types.ts'
import type { RequestMethodResponse } from '../schema/index.ts'

// What the users API offers, from its `get capabilities` action:
export interface Capabilities {
  hasPasskeys?: boolean
  hasTotp?: boolean
  hasPasswordChange?: boolean
  hasPasswordReset?: boolean
}

// The `login` options of the admin:
export interface LoginOptions {
  additionalFields?: Record<string, any>
  redirectAfterLogin?: string
}

// A loaded page belongs to one user: the session sets the user once, and
// resolves the views for it. A logout or another user loads the start page.

export class Session {
  readonly #adminContext: AdminContext
  readonly #api: Api
  readonly #users: ReturnType<typeof getUserResources>
  readonly #viewRegistry: ViewRegistry
  readonly #login: LoginOptions
  readonly #user: ShallowRef<AdminUser | null>
  #renewal: Promise<AdminUser | null> | null = null
  #logins = 0
  // The responses of `request({ cache: 'global' })`:
  /** @internal */
  loadCache: Record<string, Promise<any>> = {}
  /** @internal */
  capabilities: Capabilities = {}
  // Set once the page is left for the start page:
  /** @internal */
  leaving = false

  /** @internal */
  constructor({
    adminContext,
    viewRegistry,
    user,
    login = {}
  }: {
    adminContext: AdminContext
    viewRegistry: ViewRegistry
    user: ShallowRef<AdminUser | null>
    login?: LoginOptions
  }) {
    this.#adminContext = adminContext
    this.#api = adminContext.api
    this.#users = getUserResources(adminContext.api)
    this.#viewRegistry = viewRegistry
    this.#user = user
    this.#login = login
  }

  /** @internal */
  async start() {
    const { router } = this.#adminContext
    // The current route is the opened URL only after the first navigation:
    await router.isReady()
    // The link of password reset emails opens the admin with the token in the
    // fragment, which browsers don't send to servers:
    const params = new URLSearchParams(location.hash.slice(1))
    const token = params.get('password-reset')
    if (token) {
      await this.#confirmPasswordReset(token)
      // Remove the token through the router, which would otherwise restore it
      // with its next navigation:
      const { path, query } = router.currentRoute.value
      await router.replace({ path, query })
    }
    // Load the capabilities along with the user, and set the user once both
    // are there, as the login dialog and the account menu need them:
    const [, user] = await Promise.all([
      this.#fetchCapabilities(),
      this.#loadUser()
    ])
    if (user) {
      await this.#setUser(user)
      await this.#resolveViews()
    } else {
      await this.login()
    }
  }

  /**
   * Asks for the credentials and logs in, again after each failure, until it
   * succeeds or the user cancels.
   */
  async login(): Promise<AdminUser | null> {
    const loginData = await this.#adminContext.showDialog<
      Record<string, any> | 'passkey' | 'passwordReset'
    >(
      createLoginDialog(this.capabilities, this.#login.additionalFields)
    )
    if (!loginData) {
      return null
    } else if (loginData === 'passwordReset') {
      await this.#requestPasswordReset()
      return this.login()
    }
    let user
    try {
      const users = this.#users
      let response
      if (loginData === 'passkey') {
        response = await this.#request(
          users.passkeyLogin,
          await this.#getPasskey()
        )
      } else {
        response = await this.#request(users.login, loginData)
      }
      user = response.data.codeRequired
        ? (await this.#requestWithCode(users.loginCode))?.data.user
        : response.data.user
    } catch (error) {
      // Ask again quietly when the passkey prompt is cancelled:
      if (!isPasskeyPromptCancelled(error)) {
        this.#notifyError(error)
      }
      return this.login()
    }
    if (user) {
      const { redirectAfterLogin } = this.#login
      const hasViews = !!this.#viewRegistry.routeTree
      if (redirectAfterLogin && !hasViews && isHttpUrl(redirectAfterLogin)) {
        location.replace(redirectAfterLogin)
      } else {
        await this.#setUser(user)
        this.#logins++
        if (!hasViews) {
          await this.#resolveViews()
        }
      }
      return user
    } else {
      // The code step was cancelled or has expired, so ask for the password:
      return this.login()
    }
  }

  // Ask for the code of users with TOTP until it's accepted, and send it with
  // `data` to `resource`. Resolve to the response, or to `null` when the code
  // is cancelled or no longer accepted:
  async #requestWithCode(
    resource: any,
    data: Record<string, any> = {}
  ): Promise<RequestMethodResponse<any> | null> {
    const codeData = await this.#adminContext.showDialog<{ code: string }>(
      createCodeDialog()
    )
    if (codeData) {
      try {
        return await this.#request(resource, { ...data, ...codeData })
      } catch (error: any) {
        // Wrong codes answer 401, missing or expired logins 400 and too many
        // attempts 429:
        const isWrongCode = error.response?.status === 401
        // Confirmations also answer 401 once the session expired:
        if (
          isWrongCode &&
          resource === this.#users.confirmAccess &&
          !(await this.fetchUser())
        ) {
          throw error
        }
        this.#notifyError(error)
        return isWrongCode
          ? this.#requestWithCode(resource, data)
          : null
      }
    } else {
      return null
    }
  }

  // Security changes need a recent login, or a confirmation of the access with
  // the password and the code of users with TOTP, or with a passkey. Ask again
  // after each failure, and resolve to whether the access was confirmed. If the
  // session expired meanwhile, a new login confirms the access too:
  /** @internal */
  async confirmAccess(): Promise<boolean> {
    const data = await this.#adminContext.showDialog<
      { password: string } | 'passkey'
    >(
      createConfirmAccessDialog(
        this.capabilities,
        // Only logged-in users confirm their access:
        this.#adminContext.user!
      )
    )
    if (data) {
      const logins = this.#logins
      try {
        const users = this.#users
        const body =
          data === 'passkey'
            ? { passkey: await this.#getPasskey() }
            : { password: data.password }
        const response = await this.#request(users.confirmAccess, body)
        // Cancelling the code ends the confirmation, like the password, and so
        // do expired logins and too many attempts:
        return response.data?.codeRequired
          ? !!(await this.#requestWithCode(users.confirmAccess, body))
          : true
      } catch (error: any) {
        // The API answers 401 to wrong passwords and to expired sessions:
        if (error.response?.status === 401 && !(await this.ensureUser())) {
          return false
        } else if (logins !== this.#logins) {
          return true
        } else if (!isPasskeyPromptCancelled(error)) {
          this.#notifyError(error)
        }
      }
      return this.confirmAccess()
    } else {
      return false
    }
  }

  async #requestPasswordReset() {
    const data = await this.#adminContext.showDialog<{ username: string }>(
      createPasswordResetDialog()
    )
    if (data) {
      try {
        await this.#request(this.#users.passwordReset, data)
        // The server doesn't tell whether the account exists:
        this.#adminContext.notify({
          type: 'info',
          text: 'If the account exists, we sent you an email.'
        })
      } catch (error) {
        this.#notifyError(error)
      }
    }
  }

  async #confirmPasswordReset(token: string) {
    const data = await this.#adminContext.showDialog<{ password: string }>(
      createNewPasswordDialog()
    )
    if (data) {
      try {
        await this.#request(this.#users.passwordResetConfirm, {
          token,
          password: data.password
        })
        this.#adminContext.notify({
          type: 'success',
          text: 'Your password was changed. Please log in.'
        })
      } catch (error: any) {
        // Ask again with the same token for invalid passwords:
        const errors = error.response?.data?.errors
        if (errors) {
          this.#adminContext.notify(createInvalidPasswordNotification(errors))
          await this.#confirmPasswordReset(token)
        } else {
          this.#notifyError(error)
        }
      }
    }
  }

  /**
   * Asks about unsaved changes, logs out and loads the start page. Resolves to
   * whether it worked.
   */
  async logout(): Promise<boolean> {
    const { routes } = this.#adminContext
    await Promise.all(routes.map(waitUntilSubmitted))
    if (
      routes.some(route => route.isDirty) &&
      !(await confirmDiscard({ adminContext: this.#adminContext }))
    ) {
      return false
    }
    try {
      await this.#request(this.#users.logout)
      this.#loadStartPage()
      return true
    } catch (error) {
      console.error(error)
      return false
    }
  }

  /** Fetches the user of the server's session. */
  async fetchUser() {
    const user = await this.#loadUser()
    if (user) {
      if (this.#isOtherUser(user)) {
        const isDirty = this.#adminContext.routes.some(route => route.isDirty)
        await alert(
          { adminContext: this.#adminContext },
          `Another user is logged in.${
            isDirty ? ' Unsaved changes were not saved.' : ''
          }`
        )
      }
      await this.#setUser(user)
    }
    return user
  }

  async #loadUser(): Promise<AdminUser | null> {
    try {
      const response = await this.#request(this.#users.self)
      return response.data || null
    } catch (error) {
      this.#notifyError(error)
      return null
    }
  }

  async #fetchCapabilities() {
    try {
      const response = await this.#request(this.#users.capabilities)
      this.capabilities = response.data
    } catch (error) {
      this.#notifyError(error)
    }
  }

  /**
   * Asks to log in if the session expired, and resolves to the user, or `null`
   * if the user cancels. Calls at the same time share one login.
   */
  async ensureUser(): Promise<AdminUser | null> {
    this.#renewal ||= (async () => (
      (await this.fetchUser()) || this.login()
    ))().finally(() => {
      this.#renewal = null
    })
    return this.#renewal
  }

  // Send a request to the API with `send()`. The API answers 401 both once the
  // session expired and when the user may not access a resource, so we fetch
  // the session, and if it expired, log in and send the request again. The
  // count of logins tells requests refused at the same time that one of them
  // already logged in. Security changes answer `confirmationRequired` without
  // a recent login, so we confirm the access and send them again. Cancelled
  // confirmations end the request quietly, like aborted ones:
  /** @internal */
  async send<$Response>(send: () => Promise<$Response>): Promise<$Response> {
    const logins = this.#logins
    try {
      return await send()
    } catch (error: any) {
      if (error.response?.status === 401) {
        if (await this.#renewExpired(logins)) {
          return this.send(send)
        }
      } else if (error.response?.data?.confirmationRequired) {
        if (await this.confirmAccess()) {
          return this.send(send)
        }
        throw new DOMException('The confirmation was cancelled.', 'AbortError')
      }
      throw error
    }
  }

  // Resolve to whether the user logged in since the count was `logins`.
  // Requests refused at the same time share one login:
  async #renewExpired(logins: number): Promise<boolean> {
    if (logins === this.#logins) {
      await this.ensureUser()
    }
    return logins !== this.#logins
  }

  async #setUser(user: AdminUser) {
    if (this.#isOtherUser(user)) {
      this.#loadStartPage()
      // Don't settle, so that requests waiting for the user are neither sent
      // again nor fail before the page is left:
      await new Promise(() => {})
    }
    this.#user.value = Object.setPrototypeOf(user, AdminUser.prototype)
  }

  #isOtherUser(user: AdminUser): boolean {
    const pageUser = this.#user.value
    return !!pageUser && pageUser.id !== user.id
  }

  #loadStartPage() {
    this.leaving = true
    location.replace(this.#adminContext.router.resolve('/').href)
  }

  // Log in again if the views can't be resolved, e.g. as the API refuses the
  // user:
  async #resolveViews() {
    if (!(await this.#viewRegistry.resolve())) {
      // Users without access to the admin end up here too, as the server
      // refuses them its views:
      this.#adminContext.notify({
        type: 'error',
        title: 'Authentication Error',
        text: 'The admin could not be loaded. This user may have no access.'
      })
      await this.login()
    }
  }

  // Answer a challenge of the server with a passkey of the browser:
  async #getPasskey() {
    const options = await this.#request(this.#users.passkeyLoginOptions)
    return startAuthentication({ optionsJSON: options.data })
  }

  #request(resource: any, data: any = null) {
    const url = this.#api.getApiUrl({ url: this.#api.resources.any(resource) })
    return this.#api.request<any>({ method: resource.method, url, data })
  }

  #notifyError(error: any) {
    // Logins answer their errors in `error`, other actions in `message`:
    const { data } = error.response ?? {}
    const responseError = data?.error || data?.message || error
    this.#adminContext.notify({
      type: 'error',
      error: responseError,
      title: 'Authentication Error',
      text: responseError
    })
  }
}

// Resolve relative URLs like `location.replace()` does:
function isHttpUrl(url: string): boolean {
  return (
    URL.canParse(url, document.baseURI) &&
    /^https?:$/.test(new URL(url, document.baseURI).protocol)
  )
}
