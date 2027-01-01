import bcrypt from 'bcryptjs'
import { createHono } from '@ditojs/server'
import {
  createSource,
  createStore,
  createUser,
  setup,
  type TestUser
} from './test/helpers.ts'
import { createClient } from '../../server/src/test/client.ts'

type Client = ReturnType<typeof createClient>

let ada: TestUser
let admins: ReturnType<typeof createSource>
let host: ReturnType<typeof createHono>
let addressCount = 0

const minute = 60 * 1000

// The counts are kept per process, so each test has addresses of its own:
const createAddress = () =>
  `203.0.${113 + (addressCount >> 8)}.${addressCount++ & 255}`

function createHost({
  proxy = 1,
  limitLogins
}: { proxy?: number; limitLogins?: boolean } = {}) {
  const { api } = setup({ store: createStore(), source: admins, limitLogins })
  const host = createHono({ proxy, onError: () => {} })
  host.route('/', api)
  return host
}

// A client whose requests come through proxies with these addresses:
const createBrowser = (forwarded: string, app = host) =>
  createClient(request => {
    request.headers.set('X-Forwarded-For', forwarded)
    return app.fetch(request)
  })

const login = (client: Client, password = 'secret', username = 'ada') =>
  client.post('/admins/login', { username, password })

// Resolve to the statuses of wrong passwords, sent one after another:
async function fail(client: Client, count: number, username?: string) {
  const statuses: number[] = []
  for (let i = 0; i < count; i++) {
    statuses.push((await login(client, 'wrong', username)).status)
  }
  return statuses
}

const repeat = (status: number, count: number) => Array(count).fill(status)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  ada = await createUser(1, 'ada', 'secret')
  admins = createSource('Admin', [ada, await createUser(2, 'bob', 'secret')])
  host = createHost()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('limits per username and client', () => {
  it('make the client wait after 5 wrong passwords, and longer after each further one', async () => {
    const client = createBrowser(createAddress())
    const compare = vi.spyOn(bcrypt, 'compare')
    expect(await fail(client, 5)).toEqual(repeat(401, 5))
    for (const minutes of [1, 2, 4, 8, 15, 15]) {
      compare.mockClear()
      // Right passwords have to wait too, and aren't compared:
      const refused = await login(client)
      expect(refused).toMatchObject({
        status: 429,
        data: { message: 'Too many attempts' }
      })
      expect(refused.headers.get('Retry-After')).toBe(`${minutes * 60}`)
      expect(compare).not.toHaveBeenCalled()
      vi.advanceTimersByTime(minutes * minute - 1)
      const stillRefused = await login(client)
      expect(stillRefused.status).toBe(429)
      expect(stillRefused.headers.get('Retry-After')).toBe('1')
      vi.advanceTimersByTime(1)
      expect(await fail(client, 1)).toEqual([401])
    }
  })

  it('end with the right password', async () => {
    const client = createBrowser(createAddress())
    for (let i = 0; i < 2; i++) {
      expect(await fail(client, 4)).toEqual(repeat(401, 4))
      expect((await login(client)).status).toBe(200)
    }
  })

  it('end one hour after the last wrong password', async () => {
    const client = createBrowser(createAddress())
    await fail(client, 4)
    vi.advanceTimersByTime(60 * minute - 1)
    await fail(client, 1)
    expect((await login(client)).status).toBe(429)
    vi.advanceTimersByTime(60 * minute)
    expect(await fail(client, 6)).toEqual([...repeat(401, 5), 429])
  })

  it('leave other clients and usernames alone', async () => {
    const client = createBrowser(createAddress())
    await fail(client, 5)
    expect((await login(client)).status).toBe(429)
    expect((await login(client, 'secret', 'bob')).status).toBe(200)
    expect((await login(createBrowser(createAddress()))).status).toBe(200)
  })

  it.for(['ADA', 'ádä', 'ada  '])(
    'count usernames as one that databases may find as the same: %s',
    async username => {
      const client = createBrowser(createAddress())
      await fail(client, 3, 'ada')
      await fail(client, 2, username)
      expect((await login(client)).status).toBe(429)
    }
  )

  it('answer alike for known and unknown usernames', async () => {
    const answers = []
    for (const username of ['ada', 'nobody']) {
      const client = createBrowser(createAddress())
      const list = []
      for (let i = 0; i < 7; i++) {
        const { status, headers, data } = await login(client, 'x', username)
        list.push({ status, headers: [...headers], data })
      }
      answers.push(list)
    }
    expect(answers[0].map(({ status }) => status)).toEqual([
      ...repeat(401, 5),
      429,
      429
    ])
    expect(answers[1]).toEqual(answers[0])
  })

  it('count parallel attempts as they start', async () => {
    const client = createBrowser(createAddress())
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => login(client, 'wrong'))
    )
    expect(answers.map(({ status }) => status).sort()).toEqual([
      ...repeat(401, 5),
      ...repeat(429, 3)
    ])
  })

  it(`don't count attempts that fail to compare`, async () => {
    const client = createBrowser(createAddress())
    await fail(client, 4)
    const findByUsername = vi
      .spyOn(admins, 'findByUsername')
      .mockRejectedValue(new Error('Unable to connect'))
    for (let i = 0; i < 3; i++) {
      expect((await login(client)).status).toBe(500)
    }
    findByUsername.mockRestore()
    expect(await fail(client, 2)).toEqual([401, 429])
  })
})

describe('limits per client', () => {
  it('refuse all usernames after 50 wrong passwords in 15 minutes', async () => {
    const client = createBrowser(createAddress())
    for (let i = 0; i < 49; i++) {
      await fail(client, 1, `user-${i}`)
    }
    vi.advanceTimersByTime(5 * minute)
    // Right passwords neither count nor reset the count:
    expect((await login(client)).status).toBe(200)
    expect((await login(client)).status).toBe(200)
    expect(await fail(client, 1, 'user-49')).toEqual([401])
    const refused = await login(client)
    expect(refused).toMatchObject({
      status: 429,
      data: { message: 'Too many attempts' }
    })
    expect(refused.headers.get('Retry-After')).toBe('600')
    vi.advanceTimersByTime(10 * minute)
    expect((await login(client)).status).toBe(200)
  })
})

describe('limits of parallel passwords', () => {
  it('compare at most 5 per client at once, also right ones', async () => {
    const client = createBrowser(createAddress())
    const answers = await Promise.all([
      ...Array.from({ length: 4 }, () => login(client)),
      ...Array.from({ length: 4 }, () => login(client, 'secret', 'bob')),
      login(createBrowser(createAddress()))
    ])
    expect(answers.map(({ status }) => status)).toEqual([
      ...repeat(200, 5),
      ...repeat(429, 3),
      200
    ])
    expect(answers[5].headers.get('Retry-After')).toBe('1')
    expect((await login(client)).status).toBe(200)
  })
})

describe('limits of `confirm-access`', () => {
  it('count along with the logins of the user', async () => {
    const client = createBrowser(createAddress())
    await login(client)
    const confirm = (password: string) =>
      client.post('/admins/confirm-access', { password })
    await fail(client, 3)
    expect((await confirm('wrong')).status).toBe(401)
    expect((await confirm('wrong')).status).toBe(401)
    const refused = await confirm('secret')
    expect(refused).toMatchObject({
      status: 429,
      data: { message: 'Too many attempts' }
    })
    expect(refused.headers.get('Retry-After')).toBe('60')
    vi.advanceTimersByTime(minute)
    expect((await confirm('secret')).status).toBe(204)
    expect(await fail(client, 1)).toEqual([401])
  })
})

describe('addresses of clients', () => {
  it.for([
    '10.1.2.3',
    '100.64.1.2',
    '127.0.0.1',
    '169.254.1.1',
    '172.31.0.1',
    '192.168.1.1',
    '::1',
    'fd12::1',
    'fe80::1',
    '::ffff:10.1.2.3',
    'unknown'
  ])('have no limits for %s', async address => {
    expect(await fail(createBrowser(address), 7)).toEqual(repeat(401, 7))
  })

  it.for([
    ['2001:db8:1:2::1', '2001:db8:1:2:3:4:5:6', '2001:db8:1:3::1'],
    ['2001:db8::1', '2001:db8:0:0:5::6', '2001:db8:0:1::1'],
    ['2001:db8:5::1:0:0:1', '2001:DB8:5:0::2', '2001:db8:5:1::1'],
    // IPv4 addresses mapped to IPv6, as sockets for both have them:
    ['::ffff:198.51.100.1', '198.51.100.1', '::ffff:198.51.100.2']
  ])('count %s and %s as one client, and %s as another', async addresses => {
    const [first, same, other] = addresses.map(address =>
      createBrowser(address)
    )
    await fail(first, 5)
    expect((await login(same)).status).toBe(429)
    expect((await login(other)).status).toBe(200)
  })

  it.for([1, 2])('come from the first of %s trusted proxies', async proxy => {
    const host = createHost({ proxy })
    const proxies = proxy === 2 ? ', 10.0.0.1' : ''
    const address = createAddress()
    // What the client sends itself doesn't help it:
    await fail(createBrowser(`8.8.8.8, ${address}${proxies}`, host), 5)
    expect(
      (await login(createBrowser(`9.9.9.9, ${address}${proxies}`, host))).status
    ).toBe(429)
    expect(
      (await login(createBrowser(`${createAddress()}${proxies}`, host))).status
    ).toBe(200)
  })

  it(`come from the socket without proxies`, async () => {
    const host = createHost({ proxy: 0 })
    const incoming = { socket: { remoteAddress: createAddress() } }
    const client = createClient(async request => {
      request.headers.set('X-Forwarded-For', createAddress())
      return host.fetch(request, { incoming })
    })
    expect(await fail(client, 6)).toEqual([...repeat(401, 5), 429])
  })
})

describe('the `limitLogins` option', () => {
  it('turns the limits off', async () => {
    const host = createHost({ limitLogins: false })
    const client = createBrowser(createAddress(), host)
    expect(await fail(client, 7)).toEqual(repeat(401, 7))
    expect((await login(client)).status).toBe(200)
    for (let i = 0; i < 7; i++) {
      expect(
        (await client.post('/admins/confirm-access', { password: 'x' })).status
      ).toBe(401)
    }
  })
})

describe('the stored counts', () => {
  it('keep a newer count when an older attempt ends', async () => {
    const client = createBrowser(createAddress())
    const { promise, resolve } = Promise.withResolvers<boolean>()
    vi.spyOn(admins, 'findByUsername').mockResolvedValue(ada)
    vi.spyOn(admins, 'verifyPassword')
      .mockReturnValueOnce(promise)
      .mockResolvedValue(false)
    const slowLogin = login(client)
    await vi.waitFor(() => expect(admins.verifyPassword).toHaveBeenCalled())
    vi.advanceTimersByTime(15 * minute)
    for (let i = 0; i < 10; i++) {
      await fail(client, 5, `user${i}`)
    }
    resolve(true)
    expect((await slowLogin).status).toBe(200)
    expect(await fail(client, 1, 'bob')).toEqual([429])
  })

  it('drop the ended ones first, and then the oldest', async () => {
    const client = createBrowser(createAddress())
    await fail(client, 5)
    // Skip the comparisons, as this takes many requests. Each one from a new
    // address adds two entries:
    vi.spyOn(admins, 'verifyPassword').mockResolvedValue(false)
    let count = 0
    const addClients = async (length: number) => {
      for (let i = 0; i < length; i++, count++) {
        await fail(createBrowser(`198.18.${count >> 8}.${count & 255}`), 1)
      }
    }
    await addClients(4900)
    // The counts per address end, and those per username don't:
    vi.advanceTimersByTime(15 * minute)
    await addClients(200)
    await fail(client, 1)
    expect((await login(client)).headers.get('Retry-After')).toBe('120')
    await addClients(5000)
    expect(await fail(client, 2)).toEqual([401, 401])
  })

  it('stay while their client goes on', async () => {
    vi.spyOn(admins, 'verifyPassword').mockResolvedValue(false)
    const client = createBrowser(createAddress())
    const addClients = async (start: number, length: number) => {
      for (let i = start; i < start + length; i++) {
        await fail(createBrowser(`198.19.${i >> 8}.${i & 255}`), 1)
      }
    }
    await fail(client, 4)
    await addClients(0, 3000)
    await fail(client, 1)
    await addClients(3000, 3000)
    expect(await fail(client, 1)).toEqual([429])
  })
})
