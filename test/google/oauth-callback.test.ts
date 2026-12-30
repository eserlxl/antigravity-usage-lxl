import { once } from 'node:events'
import { createServer, Server } from 'node:http'
import { createConnection, type AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import open from 'open'
import { getAccountManager } from '../../src/accounts/index.js'
import { loginCommand } from '../../src/commands/login.js'
import { startOAuthFlow } from '../../src/google/oauth.js'

const localFetch = fetch
const question = vi.fn()
const close = vi.fn()
const listenOnce = vi.fn()
vi.mock('node:readline/promises', () => ({
  createInterface: () => ({ question, close, once: listenOnce })
}))
vi.mock('open', () => ({ default: vi.fn() }))

const argv = process.argv
const exitCode = process.exitCode
const email = 'login@example.com'
const tokens = { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>())
})

afterEach(() => {
  process.argv = argv
  process.exitCode = exitCode
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function loginParams() {
  const [link] = vi.mocked(console.log).mock.calls.find(([line]) => line?.startsWith('https://accounts.google.com/'))!
  const params = new URL(link).searchParams
  const redirect = params.get('redirect_uri')!
  expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  return { redirect, state: params.get('state') }
}

function mockGoogle(exchange = Promise.resolve(Response.json(tokens))) {
  vi.mocked(fetch)
    .mockReturnValueOnce(exchange)
    .mockResolvedValueOnce(Response.json({ email }))
    .mockResolvedValueOnce(Response.json({ cloudaicompanionProject: 'project' }))
}

describe('OAuth callback server', () => {
  it('adds an account once, answers other requests and closes unfinished connections', async () => {
    let sendTokens!: (response: Response) => void
    mockGoogle(new Promise(resolve => { sendTokens = resolve }))
    const listen = vi.spyOn(Server.prototype, 'listen')
    const login = loginCommand({})
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    const { redirect, state } = loginParams()
    expect(listen).toHaveBeenCalledOnce()
    const server = listen.mock.instances[0] as Server
    expect(server.address()).toMatchObject({ address: '127.0.0.1' })
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Opening browser'))

    const socket = createConnection(Number(new URL(redirect).port), '127.0.0.1')
    await once(socket, 'connect')
    socket.write('GET / HTTP/1.1\r\n')
    const closed = once(socket, 'close')
    const callback = `${redirect}?code=test&state=${state}`
    try {
      expect((await localFetch(new URL('/favicon.ico', redirect))).status).toBe(404)
      for (const query of ['error=denied', 'error=denied&state=wrong', 'code=test', 'code=test&state=wrong']) {
        expect((await localFetch(`${redirect}?${query}`)).status).toBe(400)
      }
      expect(fetch).not.toHaveBeenCalled()

      const page = localFetch(callback)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
      expect((await localFetch(callback)).status).toBe(409)
      expect(fetch).toHaveBeenCalledOnce()
      sendTokens(Response.json(tokens))
      expect(await (await page).text()).toContain('Login Successful')
      await login
      await closed
      expect(server.listening).toBe(false)
      expect(getAccountManager().getActiveEmail()).toBe(email)
      expect(process.exit).not.toHaveBeenCalled()
    } finally {
      socket.destroy()
    }
  })

  it('fails login when the login is denied', async () => {
    const login = loginCommand({})
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    const { redirect, state } = loginParams()
    await localFetch(`${redirect}?error=denied&state=${state}`)
    await login
    expect(process.exitCode).toBe(1)
    expect(getAccountManager().getAccountEmails()).toEqual([])
  })

  it('reports a busy port and allows manual login on the same port', async () => {
    const busy = createServer().listen(0, '127.0.0.1')
    await once(busy, 'listening')
    const { port } = busy.address() as AddressInfo
    try {
      await expect(startOAuthFlow({ port })).resolves.toEqual({
        success: false, error: expect.stringMatching(new RegExp(`already in use.*${port}`, 'i'))
      })
      const listen = vi.spyOn(Server.prototype, 'listen')
      mockGoogle()
      question.mockImplementationOnce(async () => {
        const { redirect, state } = loginParams()
        return `${redirect}?state=${state}&code=test`
      })
      await expect(startOAuthFlow({ manual: true, port })).resolves.toEqual({ success: true, email })
      const redirect = `http://127.0.0.1:${port}/callback`
      expect(loginParams().redirect).toBe(redirect)
      expect(new URLSearchParams(String(vi.mocked(fetch).mock.calls[0][1]?.body)).get('redirect_uri')).toBe(redirect)
      expect(close).toHaveBeenCalledOnce()
      expect(listen).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
    } finally {
      busy.close()
    }
  })

  it('checks state before accepting a pasted error without binding a default port', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen')
    question.mockResolvedValueOnce('http://127.0.0.1:8080/callback?error=denied&state=wrong')
    await expect(startOAuthFlow({ manual: true })).resolves.toEqual({
      success: false, error: expect.stringMatching(/state mismatch/i)
    })
    expect(loginParams().redirect).toBe('http://127.0.0.1:8080/callback')
    expect(listen).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  })

  it('reports a missing redirect URL when manual login input closes', async () => {
    question.mockReturnValueOnce(new Promise(() => {}))
    const login = loginCommand({ manual: true })
    expect(listenOnce).toHaveBeenCalledWith('close', expect.any(Function))
    listenOnce.mock.calls[0][1]()
    await login

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Login failed: No redirect URL received'))
    expect(process.exitCode).toBe(1)
    expect(fetch).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })
})

describe.each([
  { name: 'login', command: ['login'] },
  { name: 'accounts add', command: ['accounts', 'add'] }
])('$name arguments', ({ command }) => {
  beforeEach(() => {
    vi.resetModules()
    process.argv = [...argv.slice(0, 2), ...command]
  })

  it('prints the URL without opening a browser and handles an error with valid state', async () => {
    process.argv.push('--no-browser')
    const login = import('../../src/index.js')
    await vi.waitFor(() => expect(console.log).toHaveBeenCalledWith('Waiting for authentication...'))
    const { redirect, state } = loginParams()
    const page = await localFetch(`${redirect}?error=denied&state=${state}`)
    await login
    expect(page.status).toBe(400)
    expect(await page.text()).toContain('Login Failed')
    expect(open).not.toHaveBeenCalled()
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Opening browser'))
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('denied'))
    expect(process.exitCode).toBe(1)
    expect(process.exit).not.toHaveBeenCalled()
  })

  it.each(['1234junk', '0', '65536', '-1', '1.5', '1e3', '0x10', ' 80'])('rejects port %j', async port => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const flow = vi.spyOn(await import('../../src/google/oauth.js'), 'startOAuthFlow').mockResolvedValue({ success: true, email })
    process.argv.push('--port', port)
    await expect(import('../../src/index.js')).rejects.toThrow('exit')
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('1 to 65535'))
    expect(flow).not.toHaveBeenCalled()
  })

  it.each([1, 65535])('passes port %i and reports a rejected command once', async port => {
    const flow = vi.spyOn(await import('../../src/google/oauth.js'), 'startOAuthFlow').mockRejectedValue(new Error('Login unavailable'))
    process.argv.push('-p', String(port))
    await import('../../src/index.js')
    expect(flow).toHaveBeenCalledWith(expect.objectContaining({ port }))
    expect(console.error).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Login unavailable'))
    expect(process.exitCode).toBe(1)
  })
})
