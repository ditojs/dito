import net from 'net'
import { createTestApp, serveTestApp } from './app.js'

describe('serveTestApp()', () => {
  it('receives the requests to its url', async () => {
    const app = createTestApp()
    const { url, close } = await serveTestApp(app, {
      routes: hono => hono.get('/', c => c.text('app'))
    })
    // Servers of other processes may bind the app's port on specific loopback
    // addresses, wherever the address isn't taken yet:
    const port = +new URL(url).port
    const servers: net.Server[] = []
    for (const host of ['127.0.0.1', '::1']) {
      const server = net.createServer(socket => {
        socket.end('HTTP/1.1 426 Upgrade Required\r\n\r\n')
      })
      await new Promise<void>(resolve => {
        server.once('error', () => resolve())
        server.listen({ host, port }, () => {
          servers.push(server)
          resolve()
        })
      })
    }
    try {
      const response = await fetch(url)
      expect(await response.text()).toBe('app')
    } finally {
      for (const server of servers) {
        server.close()
      }
      await close()
      await app.adapter.knex.destroy()
    }
  })
})
