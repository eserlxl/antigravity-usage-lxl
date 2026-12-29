/**
 * Tests for cache management
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { saveCache, loadCache, invalidateCache } from '../../src/accounts/cache.js'
import { ensureAccountDir, saveAccountCache } from '../../src/accounts/storage.js'
import type { QuotaSnapshot } from '../../src/quota/types.js'

describe('accounts/cache', () => {
  const testEmail = 'test@example.com'
  const now = Date.parse('2026-01-15T10:00:00Z')
  const snapshot: QuotaSnapshot = {
    timestamp: new Date(now).toISOString(),
    method: 'google',
    email: testEmail,
    models: [{ label: 'Test Model', modelId: 'test-model', isExhausted: false, remainingPercentage: 0.75 }]
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    ensureAccountDir(testEmail)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the snapshot and whole seconds of age even when the TTL expires', () => {
    expect(loadCache(testEmail)).toBeNull()
    saveCache(testEmail, snapshot)
    expect(loadCache(testEmail)).toEqual({ snapshot, valid: true, age: 0 })
    vi.setSystemTime(now + 299_999)
    expect(loadCache(testEmail)).toEqual({ snapshot, valid: true, age: 299 })
    vi.setSystemTime(now + 300_000)
    expect(loadCache(testEmail)).toEqual({ snapshot, valid: false, age: 300 })
  })

  it('accepts IDE figures only for the account that they name', () => {
    const cached = (email?: string) => {
      saveCache(testEmail, { ...snapshot, method: 'local', email })
      return loadCache(testEmail)?.snapshot.method
    }
    expect(cached(testEmail)).toBe('local')
    expect(cached('other@example.com')).toBeUndefined()
    expect(cached(undefined)).toBeUndefined()
  })

  it.each(['invalid', new Date(now + 1).toISOString()])('rejects cachedAt %s', cachedAt => {
    saveAccountCache(testEmail, { cachedAt, ttl: 300, data: snapshot })
    expect(loadCache(testEmail)).toBeNull()
  })

  it.each(['model', 'bucket'])('expires at the next %s reset within the TTL', source => {
    const past = new Date(now - 1000).toISOString()
    const next = new Date(now + 1000).toISOString()
    saveCache(testEmail, {
      ...snapshot,
      models: [{ ...snapshot.models[0], resetTime: source === 'model' ? next : past }],
      quotaGroups: [{
        displayName: 'Test',
        buckets: [{
          bucketId: 'weekly', displayName: 'Weekly', window: 'weekly', remainingPercentage: 20,
          resetTime: source === 'bucket' ? next : past
        }]
      }]
    })
    vi.setSystemTime(now + 999)
    expect(loadCache(testEmail)?.valid).toBe(true)
    vi.setSystemTime(now + 1000)
    expect(loadCache(testEmail)?.valid).toBe(false)
  })

  it('expires when a limit reset between the answer and its saving', () => {
    const resetTime = new Date(now + 400).toISOString()
    vi.setSystemTime(now + 1000)
    saveCache(testEmail, { ...snapshot, models: [{ ...snapshot.models[0], resetTime }] })
    expect(loadCache(testEmail)?.valid).toBe(false)
  })

  it('deletes the cached snapshot on invalidation', () => {
    saveCache(testEmail, snapshot)
    expect(loadCache(testEmail)).not.toBeNull()
    invalidateCache(testEmail)
    expect(loadCache(testEmail)).toBeNull()
  })
})
