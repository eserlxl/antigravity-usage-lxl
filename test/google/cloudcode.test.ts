import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveAccountTokens } from '../../src/accounts/storage.js'
import { CloudCodeClient } from '../../src/google/cloudcode.js'
import { TokenManager } from '../../src/google/token-manager.js'

describe('CloudCodeClient', () => {
  const email = 'cloud@example.com'
  let client: CloudCodeClient

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-01-01T00:00:00Z') })
    saveAccountTokens(email, { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 })
    client = new CloudCodeClient(new TokenManager(email))
    vi.stubGlobal('fetch', vi.fn<typeof fetch>())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shares a single refresh between simultaneous requests', async () => {
    vi.advanceTimersByTime(3_600_000)
    vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('/token')
      ? Response.json({ access_token: 'new', expires_in: 3600 })
      : Response.json({}))

    await Promise.all([client.loadCodeAssist(), client.fetchAvailableModels()])

    expect(fetch).toHaveBeenCalledTimes(3)
    for (const [, init] of vi.mocked(fetch).mock.calls.slice(1)) {
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer new' })
    }
  })

  it('reports a 15 second timeout as a network error', async () => {
    const signal = AbortSignal.abort(new DOMException('timeout', 'TimeoutError'))
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal)
    vi.mocked(fetch).mockImplementation(async (_, init) => {
      init?.signal?.throwIfAborted()
      return Response.json({})
    })

    await expect(client.loadCodeAssist()).rejects.toMatchObject({
      name: 'NetworkError', message: expect.stringMatching(/timed out.*15 seconds/i)
    })
    expect(timeout).toHaveBeenCalledWith(15_000)
  })

  it('advises logging in for a 401', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('unauthorized', { status: 401 }))

    await expect(client.loadCodeAssist()).rejects.toMatchObject({
      name: 'AuthenticationError', message: expect.stringContaining('antigravity-usage login')
    })
  })

  it('reports a 403 as a permission denial', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('forbidden', { status: 403 }))

    const error = await client.loadCodeAssist().catch((err: unknown) => err)
    expect(error).toMatchObject({
      name: 'APIError', statusCode: 403, message: expect.stringMatching(/Google denied permission for this account/i)
    })
    expect((error as Error).message).not.toMatch(/login/i)
  })

  it.each([
    ['12', 'Rate limited by Google API. Retry after 12 seconds.'],
    ['Thu, 01 Jan 2026 00:00:03 GMT', 'Rate limited by Google API. Retry after 3 seconds.'],
    ['Wed, 31 Dec 2025 23:59:59 GMT', 'Rate limited by Google API'],
    ['0', 'Rate limited by Google API'],
    ['-1', 'Rate limited by Google API'],
    ['1.5', 'Rate limited by Google API'],
    ['later', 'Rate limited by Google API'],
    ['at 12:00', 'Rate limited by Google API'],
    [null, 'Rate limited by Google API']
  ] as const)('parses Retry-After %s', async (value, message) => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, {
      status: 429, headers: value === null ? {} : { 'Retry-After': value }
    }))
    await expect(client.loadCodeAssist()).rejects.toMatchObject({ name: 'RateLimitError', message })
  })

  it('rounds a future Retry-After date up to seconds', async () => {
    vi.advanceTimersByTime(500)
    vi.mocked(fetch).mockResolvedValue(new Response(null, {
      status: 429, headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:03 GMT' }
    }))
    await expect(client.loadCodeAssist()).rejects.toMatchObject({
      message: 'Rate limited by Google API. Retry after 3 seconds.'
    })
  })
})
