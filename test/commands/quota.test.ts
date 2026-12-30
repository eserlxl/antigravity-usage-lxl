import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAccountManager } from '../../src/accounts/manager.js'
import * as storage from '../../src/accounts/storage.js'
import { quotaCommand } from '../../src/commands/quota.js'
import { getAccountDir } from '../../src/core/env.js'
import {
  AntigravityNotRunningError, APIError, AuthenticationError, LocalConnectionError,
  NetworkError, NoAuthMethodAvailableError, NotLoggedInError, PortDetectionError, RateLimitError
} from '../../src/core/errors.js'
import { fetchQuota } from '../../src/quota/service.js'
import type { QuotaSnapshot } from '../../src/quota/types.js'

vi.mock('../../src/quota/service.js', () => ({ fetchQuota: vi.fn() }))

describe('quota --json', () => {
  const exitCode = process.exitCode
  const email = 'test@example.com'
  const other = 'other@example.com'
  const tokens = { accessToken: 'test', refreshToken: '', expiresAt: Date.now() + 3_600_000 }
  const snapshot: QuotaSnapshot = {
    email, method: 'google', timestamp: '2026-01-01T00:00:00Z',
    models: [{ label: 'Gemini', modelId: 'gemini', remainingPercentage: 0.7, isExhausted: false }]
  }

  beforeEach(() => {
    getAccountManager().addAccount({ ...tokens, email }, email)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
  })

  afterEach(() => {
    process.exitCode = exitCode
    vi.mocked(fetchQuota).mockReset()
    vi.restoreAllMocks()
  })

  function output() {
    expect(console.log).toHaveBeenCalledOnce()
    return JSON.parse(vi.mocked(console.log).mock.calls[0].join(' '))
  }

  it.each<[unknown, string[]]>([
    [new NoAuthMethodAvailableError('   IDE: closed\n   agy: signed out'), ['❌ Unable to fetch quota. Start Antigravity in your IDE, sign in to the agy CLI, or run `antigravity-usage login`.\n   IDE: closed\n   agy: signed out']],
    [new AntigravityNotRunningError(), [
      '❌ Antigravity language server is not running. Please start Antigravity in your IDE.',
      '\nTip: Make sure Antigravity is running in your IDE (VSCode, etc.)'
    ]],
    [new LocalConnectionError(), [
      '❌ Failed to connect to local Antigravity server.',
      '\nTip: Try restarting your IDE or the Antigravity extension.'
    ]],
    [new PortDetectionError(), [
      '❌ Could not detect Antigravity server port.',
      '\nTip: This may happen if the Antigravity language server is still starting up.'
    ]],
    [new NotLoggedInError(), ['❌ Not logged in. Run: antigravity-usage login']],
    [new AuthenticationError(), ['❌ Authentication failed. Please login again.']],
    [new NetworkError(), ['❌ Network error. Please check your connection.']],
    [new RateLimitError('Rate limited by Google API. Retry after 12 seconds.'), ['❌ Rate limited by Google API. Retry after 12 seconds.']],
    [new RateLimitError('Slow down'), ['❌ Slow down']],
    [new APIError('Server failed', 500), ['❌ Server failed']],
    [new Error('boom'), ['❌ Failed to fetch quota: boom']],
    ['boom', ['❌ Failed to fetch quota: Unknown error']]
  ])('reports %s only to stderr and exits with 1', async (error, expected) => {
    vi.mocked(fetchQuota).mockRejectedValueOnce(error)

    await expect(quotaCommand({ json: true })).rejects.toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(console.log).not.toHaveBeenCalled()
    expect(vi.mocked(console.error).mock.calls).toEqual(expected.map(line => [line]))
  })

  it.each([false, true])('shows the rate limit wait for all accounts with json=%s', async json => {
    const message = 'Rate limited by Google API. Retry after 12 seconds.'
    vi.mocked(fetchQuota).mockRejectedValue(new RateLimitError(message))

    await quotaCommand({ all: true, refresh: true, json })

    if (json) {
      expect(output()).toMatchObject([{ email, status: 'error', error: message }])
    } else {
      expect(vi.mocked(console.log).mock.calls.flat().join('\n')).toContain(message)
    }
    expect(process.exitCode).toBe(1)
  })

  it.each([
    [false, 'updateLastUsed'], [true, 'updateLastUsed'],
    [false, 'saveAccountCache'], [true, 'saveAccountCache']
  ] as const)('keeps the fresh result with all=%s when %s fails', async (all, write) => {
    storage.saveAccountCache(email, { cachedAt: snapshot.timestamp, ttl: 0, data: { ...snapshot, planType: 'old' } })
    vi.spyOn(storage, write).mockImplementationOnce(() => { throw new Error('disk full') })
    vi.mocked(fetchQuota).mockResolvedValueOnce(snapshot)

    await quotaCommand({ all, json: true })

    expect(output()).toEqual(all ? [{ email, isActive: true, status: 'success', snapshot }] : snapshot)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('disk full'))
    expect(process.exitCode).toBe(exitCode)
  })

  it('keeps IDE figures for the account that the IDE uses, so that --all can show them', async () => {
    getAccountManager().addAccount({ ...tokens, email: other }, other)
    getAccountManager().setActiveAccount(email)
    const local: QuotaSnapshot = { ...snapshot, method: 'local', email: other }
    vi.mocked(fetchQuota).mockResolvedValueOnce(local).mockResolvedValue(snapshot)
    await quotaCommand({ json: true })
    vi.mocked(console.log).mockClear()

    await quotaCommand({ all: true, json: true })

    const results = output()
    expect(results).toHaveLength(2)
    expect(results.find((result: { email: string }) => result.email === email)).toMatchObject({ status: 'success' })
    expect(results.find((result: { email: string }) => result.email === other))
      .toMatchObject({ status: 'cached', snapshot: local })
  })

  it.each([
    ['local', 'stranger@example.com'], ['local', undefined], ['agy', undefined]
  ] as const)('does not cache %s figures of %s', async (method, from) => {
    vi.mocked(fetchQuota).mockResolvedValueOnce({ ...snapshot, method, email: from })

    await quotaCommand({ json: true })

    expect(storage.loadAccountCache(email)).toBeNull()
    expect(existsSync(getAccountDir('stranger@example.com'))).toBe(false)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it.each([false, true])('does not recreate an account removed during a query with all=%s', async all => {
    vi.mocked(fetchQuota).mockImplementationOnce(async () => {
      getAccountManager().removeAccount(email)
      return snapshot
    })

    await quotaCommand({ all, json: true })

    expect(existsSync(getAccountDir(email))).toBe(false)
    expect(output()).toEqual(all ? [{ email, isActive: true, status: 'success', snapshot }] : snapshot)
  })

  it.each([0, 300])('falls back to the cache only if needed with TTL %i', async ttl => {
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)
    storage.saveAccountCache(email, { cachedAt: new Date(now - 5000).toISOString(), ttl, data: snapshot })
    vi.mocked(fetchQuota).mockRejectedValueOnce(new Error('offline'))

    await quotaCommand({ all: true, json: true })

    expect(fetchQuota).toHaveBeenCalledTimes(ttl === 0 ? 1 : 0)
    expect(output()).toEqual([{
      email, isActive: true, status: 'cached', cacheAge: 5, snapshot, ...(ttl === 0 && { error: 'offline' })
    }])
    expect(process.exitCode).toBe(exitCode)
  })

  it('falls back to figures that another command saved during the request', async () => {
    const save = (planType: string, cachedAt: number) => storage.saveAccountCache(email, {
      cachedAt: new Date(cachedAt).toISOString(), ttl: 0, data: { ...snapshot, planType }
    })
    save('old', Date.now() - 60_000)
    vi.mocked(fetchQuota).mockImplementationOnce(async () => {
      save('new', Date.now())
      throw new Error('offline')
    })

    await quotaCommand({ all: true, json: true })

    expect(output()).toMatchObject([{ status: 'cached', cacheAge: 0, snapshot: { planType: 'new' } }])
  })

  it.each(['local', 'agy'] as const)('prints %s figures even if the account files cannot be read', async method => {
    vi.mocked(fetchQuota).mockResolvedValueOnce({ ...snapshot, method })
    vi.spyOn(storage, 'accountExists').mockImplementation(() => { throw new Error('not a directory') })
    vi.spyOn(storage, 'loadAccountTokens').mockImplementation(() => { throw new Error('not a directory') })

    await quotaCommand({ json: true })

    expect(output()).toMatchObject({ method })
  })

  it('reports a complete outage without falling back to invalid or future timestamps', async () => {
    getAccountManager().addAccount({ ...tokens, email: other }, other)
    storage.saveAccountCache(email, { cachedAt: 'invalid', ttl: 300, data: snapshot })
    storage.saveAccountCache(other, {
      cachedAt: new Date(Date.now() + 60_000).toISOString(), ttl: 300, data: { ...snapshot, email: other }
    })
    vi.mocked(fetchQuota).mockRejectedValue(new Error('offline'))

    await quotaCommand({ all: true, json: true })

    expect(fetchQuota).toHaveBeenCalledTimes(2)
    expect(output()).toEqual(getAccountManager().getAccountEmails().map(address => ({
      email: address, isActive: address === other, status: 'error', error: 'offline'
    })))
    expect(process.exitCode).toBe(1)
  })

  it('prints a single array and succeeds when only one refresh fails', async () => {
    getAccountManager().addAccount({ ...tokens, email: other }, other)
    const read = vi.spyOn(storage, 'loadAccountCache')
    vi.mocked(fetchQuota).mockImplementation(async (_, manager) => {
      if (manager?.().getEmail() === other) throw new Error('offline')
      return snapshot
    })

    await quotaCommand({ all: true, refresh: true, json: true })

    expect(read).not.toHaveBeenCalled()
    expect(output()).toEqual(expect.arrayContaining([
      { email, isActive: false, status: 'success', snapshot },
      { email: other, isActive: true, status: 'error', error: 'offline' }
    ]))
    expect(process.exitCode).toBe(exitCode)
  })

  const credits = { available: 100, monthly: 200, usedPercentage: 0.5, remainingPercentage: 0.5 }
  const creditsOnly: QuotaSnapshot = {
    email, method: 'google', timestamp: '2026-01-02T00:00:00Z', promptCredits: credits, models: []
  }

  it.each<[string, QuotaSnapshot]>([
    ['a model figure', snapshot],
    ['an exhausted model', {
      email, method: 'google', timestamp: snapshot.timestamp,
      models: [{ label: 'Claude', modelId: 'claude', isExhausted: true }]
    }],
    ['a group bucket', {
      email, method: 'google', timestamp: snapshot.timestamp, models: [],
      quotaGroups: [{
        displayName: 'Gemini Models',
        buckets: [{ bucketId: 'gemini-5h', displayName: '5h', window: '5h', remainingPercentage: 70 }]
      }]
    }]
  ])('keeps saved %s when a fresh snapshot has only prompt credits', async (_, saved) => {
    const entry = { cachedAt: snapshot.timestamp, ttl: 0, data: saved }
    storage.saveAccountCache(email, entry)
    vi.mocked(fetchQuota).mockResolvedValueOnce(creditsOnly)

    await quotaCommand({ json: true })

    expect(output()).toEqual(creditsOnly)
    expect(storage.loadAccountCache(email)).toEqual(entry)
  })

  it('updates the cache of a credits-only account when no saved figures exist', async () => {
    storage.saveAccountCache(email, {
      cachedAt: snapshot.timestamp, ttl: 300,
      data: { ...creditsOnly, promptCredits: { available: 150, monthly: 200, usedPercentage: 0.25, remainingPercentage: 0.75 } }
    })
    vi.mocked(fetchQuota).mockResolvedValueOnce(creditsOnly)

    await quotaCommand({ json: true })

    expect(output()).toEqual(creditsOnly)
    expect(storage.loadAccountCache(email)?.data).toEqual(creditsOnly)
  })
})
