/**
 * Cache management for quota data
 */

import { loadAccountCache, saveAccountCache, deleteAccountCache } from './storage.js'
import { getCacheTTL } from './config.js'
import { debug } from '../core/logger.js'
import type { QuotaSnapshot } from '../quota/types.js'
import type { CachedQuota } from './types.js'

/**
 * A stale snapshot can still be used if a normal quota request fails.
 */
export function loadCache(email: string): { snapshot: QuotaSnapshot; valid: boolean; age: number } | null {
  const cache = loadAccountCache(email)
  if (cache?.data?.method !== 'google') return null
  const snapshot = cache.data
  if (snapshot.email !== undefined && snapshot.email !== email) return null

  const cachedAt = Date.parse(cache.cachedAt)
  const now = Date.now()
  if (!Number.isFinite(cachedAt) || cachedAt > now) return null

  const hasReset = ({ resetTime }: { resetTime?: string }) => {
    if (typeof resetTime !== 'string') return false
    const reset = Date.parse(resetTime)
    return reset > cachedAt && reset <= now
  }
  const ageMs = now - cachedAt
  const valid = ageMs < cache.ttl * 1000 &&
    !snapshot.models.some(hasReset) &&
    !snapshot.quotaGroups?.some(group => group.buckets.some(hasReset))
  debug('cache', `Cache for ${email} is ${valid ? 'valid' : 'stale'}`)
  return { snapshot, valid, age: Math.floor(ageMs / 1000) }
}

/**
 * Save quota data to cache
 */
export function saveCache(email: string, data: QuotaSnapshot): void {
  const ttl = getCacheTTL()
  
  const cache: CachedQuota = {
    cachedAt: new Date().toISOString(),
    ttl,
    data
  }
  
  saveAccountCache(email, cache)
  debug('cache', `Cached quota for ${email}, TTL: ${ttl}s`)
}

/**
 * Invalidate cache for an account
 */
export function invalidateCache(email: string): void {
  deleteAccountCache(email)
  debug('cache', `Invalidated cache for ${email}`)
}
