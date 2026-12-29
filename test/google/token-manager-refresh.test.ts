import fs, { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  deleteAccount, loadAccountTokens, saveAccountMetadata, saveAccountTokens, setActiveAccountEmail
} from '../../src/accounts/index.js'
import { refreshAccountCommand } from '../../src/commands/accounts.js'
import { getAccountDir, getTokensPath } from '../../src/core/env.js'
import { TokenManager } from '../../src/google/token-manager.js'

vi.mock(import('node:fs'), async importOriginal => {
  const fs = await importOriginal()
  return {
    ...fs,
    readFileSync: vi.fn(fs.readFileSync) as typeof fs.readFileSync,
    writeFileSync: vi.fn(fs.writeFileSync)
  }
})

const email = 'refresh@example.com'
const original = { email, accessToken: 'old-access-token', refreshToken: 'refresh', expiresAt: 0, projectId: 'old-project' }
const response = { access_token: 'new', refresh_token: 'rotated', expires_in: 3600 }
const exitCode = process.exitCode

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(response)))
  saveAccountTokens(email, original)
})

afterEach(() => {
  process.exitCode = exitCode
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('TokenManager updates', () => {
  it('does nothing for an unchanged project ID', () => {
    const manager = new TokenManager(email)
    vi.clearAllMocks()
    manager.setProjectId(original.projectId)
    expect(readFileSync).not.toHaveBeenCalled()
    expect(writeFileSync).not.toHaveBeenCalled()
  })

  it('only adds the project to an access-only legacy login', () => {
    const legacy = { accessToken: 'access', expiresAt: Date.now() + 600_000, scope: 'profile' }
    writeFileSync(getTokensPath(), JSON.stringify(legacy))
    new TokenManager().setProjectId('project')
    expect(JSON.parse(readFileSync(getTokensPath(), 'utf8'))).toEqual({ ...legacy, projectId: 'project' })
  })

  it('preserves a project saved while the refresh was in flight', async () => {
    const manager = new TokenManager(email)
    const pending = manager.refreshToken()
    saveAccountTokens(email, { ...original, projectId: 'project' })
    await pending

    expect(loadAccountTokens(email)).toEqual({
      email, accessToken: 'new', refreshToken: 'rotated', expiresAt: Date.now() + 3_600_000, projectId: 'project'
    })
    expect(manager.getProjectId()).toBe('project')
  })

  it.each(['refresh', 'other-refresh'])('keeps a concurrent refresh with refresh token %s', async refreshToken => {
    const manager = new TokenManager(email)
    const pending = manager.getValidAccessToken()
    const newer = { ...original, accessToken: 'other', refreshToken, expiresAt: Date.now() + 600_000 }
    saveAccountTokens(email, newer)

    await expect(pending).resolves.toBe('other')
    expect(loadAccountTokens(email)).toEqual(newer)
  })

  it('updates the original legacy file even with a stored email and a new active account', async () => {
    const legacy = { ...original, email: 'legacy@example.com', scope: 'profile' }
    writeFileSync(getTokensPath(), JSON.stringify(legacy))
    const manager = new TokenManager()
    setActiveAccountEmail(email)
    manager.setProjectId('project')
    await manager.refreshToken()

    expect(JSON.parse(readFileSync(getTokensPath(), 'utf8'))).toEqual({
      ...legacy, projectId: 'project', accessToken: 'new', refreshToken: 'rotated', expiresAt: Date.now() + 3_600_000
    })
    expect(existsSync(getAccountDir(legacy.email))).toBe(false)
    expect(loadAccountTokens(email)).toEqual(original)
  })

  it('skips a refresh save after the account directory disappears', async () => {
    const pending = new TokenManager(email).refreshToken()
    deleteAccount(email)
    await pending
    expect(existsSync(getAccountDir(email))).toBe(false)
  })

  it('finishes if logout removes the directory during the last-used update', async () => {
    const now = new Date().toISOString()
    saveAccountMetadata(email, { email, addedAt: now, lastUsed: now })
    const manager = new TokenManager(email)
    vi.mocked(readFileSync)
      .mockImplementationOnce(file => fs.readFileSync(file))
      .mockImplementationOnce(file => {
        const content = fs.readFileSync(file, 'utf8')
        deleteAccount(email)
        return content
      })

    await manager.refreshToken()
    expect(fetch).toHaveBeenCalledOnce()
    expect(existsSync(getAccountDir(email))).toBe(false)
  })

  it.each(['account', 'legacy'])('leaves the %s file removed even if unlinked just after reading it', async kind => {
    const path = kind === 'legacy' ? getTokensPath() : join(getAccountDir(email), 'tokens.json')
    if (kind === 'legacy') writeFileSync(path, JSON.stringify(original))
    const manager = new TokenManager(kind === 'legacy' ? undefined : email)
    vi.mocked(readFileSync).mockImplementationOnce(file => {
      const content = fs.readFileSync(file, 'utf8')
      unlinkSync(path)
      return content
    })

    await manager.refreshToken()
    expect(existsSync(path)).toBe(false)
  })

  it('reports a full disk once without another request or replacing the login', async () => {
    const manager = new TokenManager(email)
    const failure = Object.assign(new Error('No space left'), { code: 'ENOSPC' })
    vi.mocked(writeFileSync).mockImplementationOnce(() => { throw failure })
    const pending = expect(manager.refreshToken()).rejects.toBe(failure)
    await vi.runAllTimersAsync()
    await pending

    expect(fetch).toHaveBeenCalledOnce()
    expect(loadAccountTokens(email)).toEqual(original)
    expect(manager.isTokenExpired()).toBe(true)
  })

  it('shares a rejected refresh, leaves the login intact and allows a later refresh', async () => {
    const manager = new TokenManager(email)
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...response, expires_in: -1 }))
    const results = await Promise.allSettled([manager.refreshToken(), manager.getValidAccessToken()])
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected'])
    expect(fetch).toHaveBeenCalledOnce()
    expect(loadAccountTokens(email)).toEqual(original)
    await expect(manager.getValidAccessToken()).resolves.toBe('new')
  })

  it('retries a rate limit and a non-JSON server error with backoff', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    const pending = new TokenManager(email).getValidAccessToken()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetch).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2000)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toBe('new')
  })
})

describe('accounts refresh', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
  })

  it.each([
    [400, 'invalid_grant', true], [401, 'invalid_token', true],
    [400, 'invalid_client', false], [401, 'unauthorized_client', false]
  ] as const)('reports HTTP %i %s immediately with the right advice', async (status, error, login) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error }, { status }))
    await expect(refreshAccountCommand(email, {})).rejects.toThrow('exit')
    expect(fetch).toHaveBeenCalledOnce()
    expect(process.exit).toHaveBeenCalledWith(1)
    const output = [console.log, console.error, console.warn].flatMap(fn => vi.mocked(fn).mock.calls).join(' ')
    expect(output).toContain(error)
    expect(/login|re-authenticate/i.test(output)).toBe(login)
  })

  it('fails --all on a temporary outage even when another account succeeds', async () => {
    saveAccountTokens('other@example.com', { ...original, email: 'other@example.com', expiresAt: Date.now() + 3_600_000 })
    vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'))
    const pending = refreshAccountCommand(undefined, { all: true })
    await vi.runAllTimersAsync()
    await pending

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(process.exitCode).toBe(1)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('other@example.com'))
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/try again later/i))
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringMatching(/login|re-authentication/i))
  })
})
