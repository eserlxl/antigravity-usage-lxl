import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureAccountDir, saveAccountTokens } from '../../src/accounts/storage.js'
import { getAccountDir } from '../../src/core/env.js'
import { NotLoggedInError } from '../../src/core/errors.js'
import { TokenManager } from '../../src/google/token-manager.js'

describe('TokenManager', () => {
  const email = 'test@example.com'

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'new', expires_in: 3600 })))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects an empty token record', async () => {
    ensureAccountDir(email)
    writeFileSync(join(getAccountDir(email), 'tokens.json'), '{}')
    const manager = new TokenManager(email)

    expect(manager.isLoggedIn()).toBe(false)
    expect(manager.isTokenExpired()).toBe(true)
    await expect(manager.getValidAccessToken()).rejects.toThrow(NotLoggedInError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses an access token without a refresh token until its exact expiry', async () => {
    const expiresAt = Date.now() + 240_000
    saveAccountTokens(email, { accessToken: 'current', refreshToken: '', expiresAt })
    const manager = new TokenManager(email)

    expect(manager.isLoggedIn()).toBe(true)
    expect(manager.isTokenExpired()).toBe(false)
    await expect(manager.getValidAccessToken()).resolves.toBe('current')
    vi.setSystemTime(expiresAt - 1)
    await expect(manager.getValidAccessToken()).resolves.toBe('current')

    vi.setSystemTime(expiresAt)
    expect(manager.isLoggedIn()).toBe(false)
    expect(manager.isTokenExpired()).toBe(true)
    await expect(manager.getValidAccessToken()).rejects.toThrow(NotLoggedInError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refreshes a renewable token when exactly five minutes remain', async () => {
    const expiresAt = Date.now() + 300_001
    saveAccountTokens(email, { accessToken: 'current', refreshToken: 'refresh', expiresAt })
    const manager = new TokenManager(email)

    expect(manager.isTokenExpired()).toBe(false)
    await expect(manager.getValidAccessToken()).resolves.toBe('current')
    vi.setSystemTime(expiresAt - 300_000)
    expect(manager.isTokenExpired()).toBe(true)
    expect(manager.isLoggedIn()).toBe(true)
    await expect(manager.getValidAccessToken()).resolves.toBe('new')
    expect(fetch).toHaveBeenCalledOnce()
  })
})
