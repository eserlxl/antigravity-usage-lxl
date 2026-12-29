/**
 * Tests for OAuth helper functions
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { extractProjectId, pickOnboardTier, refreshAccessToken, resolveProjectId } from '../../src/google/oauth.js'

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

  it.each([
    'not JSON', 'null', '{}',
    '{"access_token":42,"expires_in":60}',
    '{"access_token":"  ","expires_in":60}',
    '{"access_token":"a","expires_in":"60"}',
    '{"access_token":"a","expires_in":0}',
    '{"access_token":"a","expires_in":-1}',
    '{"access_token":"a","expires_in":1e308}',
    '{"access_token":"a","expires_in":1e309}'
  ])('rejects an invalid token response %s', async body => {
    vi.mocked(fetch).mockResolvedValue(new Response(body))
    await expect(refreshAccessToken('refresh')).rejects.toMatchObject({
      name: 'TokenRefreshError', isRetryable: false, message: expect.stringMatching(/invalid/i)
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
