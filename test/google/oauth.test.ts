/**
 * Tests for OAuth helper functions
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import open from 'open'
import { getAccountManager } from '../../src/accounts/manager.js'
import { getConfigDir, getTokensPath } from '../../src/core/env.js'
import {
  extractProjectId, pickOnboardTier, refreshAccessToken, resolveProjectId, startOAuthFlow
} from '../../src/google/oauth.js'

const page = { writeHead: vi.fn(), end: vi.fn() }
const server = new EventEmitter()

vi.mock('node:http', () => ({
  createServer: () => Object.assign(server, {
    listen: () => queueMicrotask(() => server.emit('listening')),
    address: () => ({ port: 12345 }),
    close: () => server.removeAllListeners(),
    closeAllConnections: vi.fn()
  })
}))

vi.mock('open', () => ({
  default: vi.fn((url: string) => {
    const state = new URL(url).searchParams.get('state')
    server.emit('request', { url: `/callback?code=test&state=${state}` }, page)
  })
}))

vi.mock(import('node:crypto'), async importOriginal => ({
  ...await importOriginal(),
  randomBytes: (size: number) => Buffer.alloc(size, 0xab)
}))

describe('OAuth requests', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the status, OAuth code and server reason', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({
      error: 'invalid_client', error_description: 'Unknown client'
    }, { status: 400 }))

    await expect(refreshAccessToken('refresh')).rejects.toMatchObject({
      statusCode: 400, oauthError: 'invalid_client', isRetryable: false,
      message: expect.stringContaining('Unknown client')
    })
  })

  const invalidTokenResponses = [
    'not JSON', 'null', '{}',
    '{"access_token":42,"expires_in":60}',
    '{"access_token":"  ","expires_in":60}',
    '{"access_token":"a","expires_in":60,"refresh_token":42}',
    '{"access_token":"a","expires_in":"60"}',
    '{"access_token":"a","expires_in":0}',
    '{"access_token":"a","expires_in":-1}',
    '{"access_token":"a","expires_in":1e308}',
    '{"access_token":"a","expires_in":1e309}'
  ]

  it.each(invalidTokenResponses)('rejects an invalid token response %s', async body => {
    vi.mocked(fetch).mockResolvedValue(new Response(body))
    await expect(refreshAccessToken('refresh')).rejects.toMatchObject({
      name: 'TokenRefreshError', isRetryable: false, message: expect.stringMatching(/invalid/i)
    })
  })

  describe('login', () => {
    const manager = getAccountManager()
    const email = 'login@example.com'
    const original = { email, accessToken: 'old', refreshToken: 'saved', expiresAt: 0 }
    const exchange = { access_token: 'new', expires_in: 3600 }

    beforeEach(() => {
      vi.clearAllMocks()
      vi.useFakeTimers()
      vi.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
      const pending = vi.getTimerCount()
      vi.useRealTimers()
      expect(pending).toBe(0)
    })

    it('prints the URL if the browser fails to open and times out after two minutes', async () => {
      vi.mocked(open).mockRejectedValueOnce(new Error('No browser'))
      const login = startOAuthFlow()
      await vi.advanceTimersByTimeAsync(120_000)
      await expect(login).resolves.toEqual({ success: false, error: 'Login timed out' })
      expect(console.log).toHaveBeenCalledWith(vi.mocked(open).mock.calls[0][0])
      expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Opening browser'))
      expect(server.listenerCount('request')).toBe(0)
    })

    it.each(invalidTokenResponses)('leaves the existing login untouched after a bad exchange %s', async body => {
      manager.addAccount(original, email)
      vi.mocked(fetch).mockResolvedValueOnce(new Response(body))

      await expect(startOAuthFlow()).resolves.toMatchObject({ success: false, error: expect.stringMatching(/invalid/i) })
      expect(fetch).toHaveBeenCalledOnce()
      expect(manager.getTokens(email)).toEqual(original)
      expect(page.end).toHaveBeenCalledWith(expect.stringContaining('Login Failed'))
    })

    it.each([
      ['HTTP error', new Response('Denied', { status: 403 }), /403.*Denied/],
      ['network error', new Error('offline'), /offline/],
      ['missing email', Response.json({}), /email/i],
      ['blank email', Response.json({ email: '  ' }), /email/i],
      ['invalid email type', Response.json({ email: 42 }), /email/i]
    ] as const)('reports a user info %s before onboarding or saving', async (_, response, reason) => {
      const requests = vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...exchange, refresh_token: 'new' }))
      if (response instanceof Error) requests.mockRejectedValueOnce(response)
      else requests.mockResolvedValueOnce(response)

      await expect(startOAuthFlow()).resolves.toMatchObject({ success: false, error: expect.stringMatching(reason) })
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(manager.getAccountEmails()).toEqual([])
      expect(manager.getActiveEmail()).toBeNull()
      expect(page.writeHead).toHaveBeenCalledWith(500, expect.anything())
      expect(page.end).toHaveBeenCalledWith(expect.stringContaining('Login Failed'))
    })

    it('asks for another login when only a different account has a refresh token', async () => {
      const other = 'other@example.com'
      manager.addAccount({ ...original, email: other }, other)
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json(exchange))
        .mockResolvedValueOnce(Response.json({ email }))

      await expect(startOAuthFlow()).resolves.toMatchObject({
        success: false, error: expect.stringMatching(/refresh token.*login again/i)
      })
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(manager.getAccountEmails()).toEqual([other])
      expect(manager.getActiveEmail()).toBe(other)
      expect(page.end).toHaveBeenCalledWith(expect.stringContaining('Login Failed'))
    })

    it.each([
      ['account', undefined],
      ['legacy', undefined],
      ['account', ''],
      ['account', '  ']
    ])('keeps the %s refresh token when Google returns %j', async (source, refresh_token) => {
      if (source === 'legacy') {
        mkdirSync(getConfigDir(), { recursive: true })
        writeFileSync(getTokensPath(), JSON.stringify(original))
      } else {
        manager.addAccount(original, email)
      }
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json({ ...exchange, refresh_token }))
        .mockResolvedValueOnce(Response.json({ email }))
        .mockResolvedValueOnce(Response.json({ cloudaicompanionProject: 'project' }))

      await expect(startOAuthFlow()).resolves.toEqual({ success: true, email })
      expect(manager.getTokens(email)).toEqual({
        email, accessToken: 'new', refreshToken: 'saved', expiresAt: Date.now() + 3_600_000, projectId: 'project'
      })
      expect(manager.getActiveEmail()).toBe(email)
      expect(existsSync(getTokensPath())).toBe(false)
    })

    it('uses random bytes for state and escapes the saved address on the success page', async () => {
      const address = `a<&>"'@example.com`
      vi.mocked(fetch)
        .mockResolvedValueOnce(Response.json({ ...exchange, refresh_token: 'fresh' }))
        .mockResolvedValueOnce(Response.json({ email: address }))
        .mockResolvedValueOnce(Response.json({}))

      await expect(startOAuthFlow()).resolves.toEqual({ success: true, email: address })
      expect(new URL(vi.mocked(open).mock.calls[0][0]).searchParams.get('state')).toBe('ab'.repeat(32))
      expect(manager.getTokens(address)?.refreshToken).toBe('fresh')
      expect(page.writeHead).toHaveBeenCalledWith(200, expect.anything())
      expect(page.end).toHaveBeenCalledWith(expect.stringContaining('Login Successful'))
      expect(page.end).toHaveBeenCalledWith(expect.stringContaining('a&lt;&amp;&gt;&quot;&#39;@example.com'))
    })
  })

  it('reports a token request timeout after 15 seconds', async () => {
    const signal = AbortSignal.abort(new DOMException('timeout', 'TimeoutError'))
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal)
    vi.mocked(fetch).mockImplementation(async (_, init) => {
      init?.signal?.throwIfAborted()
      return Response.json({})
    })

    await expect(refreshAccessToken('refresh')).rejects.toMatchObject({
      name: 'NetworkError', message: expect.stringMatching(/timed out.*15 seconds/i)
    })
    expect(timeout).toHaveBeenCalledWith(15_000)
  })

  it('limits both project requests and allows login without a project', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.mocked(fetch)
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(Response.json({ currentTier: { id: 'free' } }))
      .mockResolvedValueOnce(Response.json({ done: true, response: { cloudaicompanionProject: 'project' } }))

    await expect(resolveProjectId('access')).resolves.toMatchObject({ projectId: undefined })
    await expect(resolveProjectId('access')).resolves.toMatchObject({ projectId: 'project' })
    expect(timeout.mock.calls).toEqual([[15_000], [15_000], [15_000]])
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => init?.signal)).toEqual(
      timeout.mock.results.map(result => result.value)
    )
  })
})

describe('extractProjectId', () => {
  it('should return string value when input is non-empty string', () => {
    expect(extractProjectId('project-123')).toBe('project-123')
  })

  it('should return undefined for empty string', () => {
    expect(extractProjectId('')).toBeUndefined()
  })

  it('should extract id from object with id property', () => {
    expect(extractProjectId({ id: 'project-456' })).toBe('project-456')
  })

  it('should return undefined when object has empty id', () => {
    expect(extractProjectId({ id: '' })).toBeUndefined()
  })

  it('should return undefined when object has no id property', () => {
    expect(extractProjectId({ name: 'test' })).toBeUndefined()
  })

  it('should return undefined for null', () => {
    expect(extractProjectId(null)).toBeUndefined()
  })

  it('should return undefined for undefined', () => {
    expect(extractProjectId(undefined)).toBeUndefined()
  })

  it('should return undefined for number', () => {
    expect(extractProjectId(123)).toBeUndefined()
  })
})

describe('pickOnboardTier', () => {
  it('should return fallback when allowedTiers is undefined', () => {
    expect(pickOnboardTier(undefined, 'fallback-tier')).toBe('fallback-tier')
  })

  it('should return fallback when allowedTiers is empty', () => {
    expect(pickOnboardTier([], 'fallback-tier')).toBe('fallback-tier')
  })

  it('should return default tier when available', () => {
    const tiers = [
      { id: 'tier-1', isDefault: false },
      { id: 'tier-2', isDefault: true },
      { id: 'tier-3', isDefault: false }
    ]
    expect(pickOnboardTier(tiers, 'fallback')).toBe('tier-2')
  })

  it('should return first tier with valid id when no default', () => {
    const tiers = [
      { id: 'tier-1', isDefault: false },
      { id: 'tier-2', isDefault: false }
    ]
    expect(pickOnboardTier(tiers, 'fallback')).toBe('tier-1')
  })

  it('should skip tiers with empty id', () => {
    const tiers = [
      { id: '', isDefault: false },
      { id: 'tier-valid', isDefault: false }
    ]
    expect(pickOnboardTier(tiers, 'fallback')).toBe('tier-valid')
  })

  it('should return LEGACY when tiers exist but have no valid ids', () => {
    const tiers = [
      { id: '', isDefault: false },
      { isDefault: false }
    ]
    expect(pickOnboardTier(tiers, 'fallback')).toBe('LEGACY')
  })

  it('should prefer default tier over first tier', () => {
    const tiers = [
      { id: 'tier-1', isDefault: false },
      { id: 'tier-default', isDefault: true }
    ]
    expect(pickOnboardTier(tiers, 'fallback')).toBe('tier-default')
  })

  it('should return undefined when no fallback and empty tiers', () => {
    expect(pickOnboardTier([], undefined)).toBeUndefined()
  })
})
