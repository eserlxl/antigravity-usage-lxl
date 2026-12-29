import { once } from 'node:events'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectClient } from '../../src/local/connect-client.js'
import { probeForConnectAPI } from '../../src/local/port-prober.js'

describe('requests to a local server', () => {
  let server: Server | undefined

  async function listen(handler: RequestListener): Promise<number> {
    server = createServer(handler).listen(0, '127.0.0.1')
    await once(server, 'listening')
    return (server.address() as AddressInfo).port
  }

  beforeEach(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => timeout(Math.min(ms, 200)))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    server?.closeAllConnections()
    server?.close()
  })

  it.each([
    ['keeps sending', (_req, res) => {
      res.writeHead(200)
      const timer = setInterval(() => res.write(' '), 20)
      res.on('close', () => clearInterval(timer))
    }],
    ['switches protocols', req => {
      req.socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n')
    }]
  ] as [string, RequestListener][])('ends when the server %s', async (_, handler) => {
    const port = await listen(handler)

    await expect(probeForConnectAPI([port])).resolves.toBeNull()
    await expect(new ConnectClient(`http://127.0.0.1:${port}`).getUserStatus()).rejects.toThrow('Failed to fetch user status')
  }, 3000)

  it('probes with the body of the real request', async () => {
    const port = await listen(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      res.writeHead(JSON.parse(body).metadata ? 200 : 400).end('{}')
    })

    await expect(probeForConnectAPI([port])).resolves.toMatchObject({ port, statusCode: 200 })
  })
})
