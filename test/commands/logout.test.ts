import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAccountManager } from '../../src/accounts/manager.js'
import * as storage from '../../src/accounts/storage.js'
import { removeAccountCommand } from '../../src/commands/accounts.js'
import { logoutCommand } from '../../src/commands/logout.js'
import { getConfigDir, getGlobalConfigPath, getTokensPath } from '../../src/core/env.js'
import { loadLegacyTokens } from '../../src/google/storage.js'
import { getTokenManager, resetTokenManager } from '../../src/google/token-manager.js'

vi.mock(import('node:fs'), async importOriginal => {
  const fs = await importOriginal()
  return { ...fs, unlinkSync: vi.fn(fs.unlinkSync) }
})

describe('logout', () => {
  const exitCode = process.exitCode
  const email = 'test@example.com'
  const other = 'other@example.com'
  const tokens = { accessToken: 'test', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }
  const manager = getAccountManager()

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    process.exitCode = exitCode
    resetTokenManager()
    vi.mocked(unlinkSync).mockReset()
    vi.restoreAllMocks()
  })

  it.each([false, true])('removes a legacy-only login with all=%s', all => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify(tokens))
    expect(getTokenManager().isLoggedIn()).toBe(true)

    logoutCommand({ all })

    expect(existsSync(getTokensPath())).toBe(false)
    expect(loadLegacyTokens()).toBeNull()
    expect(getTokenManager().isLoggedIn()).toBe(false)
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Logged out'))
    expect(process.exitCode).toBe(exitCode)
  })

  it('removes both account directories and an independent legacy login with --all', () => {
    const legacy = { ...tokens, accessToken: 'legacy-access', refreshToken: 'legacy-refresh' }
    manager.addAccount({ ...tokens, email }, email)
    manager.addAccount({ ...tokens, email: other }, other)
    writeFileSync(getTokensPath(), JSON.stringify(legacy))

    logoutCommand({ all: true })

    expect(manager.getAccountEmails()).toEqual([])
    expect(manager.getActiveEmail()).toBeNull()
    expect(existsSync(getTokensPath())).toBe(false)
    expect(process.exitCode).toBe(exitCode)
  })

  it.each(['logout', 'logout email', 'accounts remove'])('removes the matching legacy copy with %s', command => {
    manager.addAccount({ ...tokens, email }, email)
    writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, accessToken: 'old', refreshToken: 'old', email }))
    expect(getTokenManager().getEmail()).toBe(email)

    if (command === 'accounts remove') removeAccountCommand(email, { force: true })
    else logoutCommand({}, command === 'logout' ? undefined : email)

    expect(manager.hasAccount(email)).toBe(false)
    expect(existsSync(getTokensPath())).toBe(false)
    expect(loadLegacyTokens()).toBeNull()
    expect(getTokenManager().getEmail()).toBeUndefined()
    expect(process.exitCode).toBe(exitCode)
  })

  it.each(['accessToken', 'refreshToken'] as const)('removes an addressless legacy copy with the same %s', key => {
    manager.addAccount({ ...tokens, email }, email)
    const legacy = { ...tokens, accessToken: 'old', refreshToken: 'old', [key]: tokens[key] }
    writeFileSync(getTokensPath(), JSON.stringify(legacy))

    logoutCommand({})

    expect(manager.hasAccount(email)).toBe(false)
    expect(existsSync(getTokensPath())).toBe(false)
    expect(getTokenManager().isLoggedIn()).toBe(false)
    expect(process.exitCode).toBe(exitCode)
  })

  it('preserves an addressless legacy login with different tokens', () => {
    manager.addAccount({ ...tokens, email }, email)
    const legacy = { ...tokens, accessToken: 'old', refreshToken: 'old' }
    writeFileSync(getTokensPath(), JSON.stringify(legacy))

    logoutCommand({})

    expect(manager.hasAccount(email)).toBe(false)
    expect(loadLegacyTokens()).toEqual(legacy)
  })

  it('leaves the legacy login alone for an unknown account', () => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify(tokens))
    logoutCommand({}, other)
    expect(loadLegacyTokens()).toEqual(tokens)
  })

  it.each([false, true])('handles a missing active account directory with legacy=%s', legacy => {
    manager.addAccount({ ...tokens, email: other }, other)
    manager.addAccount({ ...tokens, email }, email)
    storage.deleteAccount(email)
    if (legacy) writeFileSync(getTokensPath(), JSON.stringify(tokens))

    logoutCommand({})

    expect(process.exitCode).toBe(exitCode)
    expect(console.error).not.toHaveBeenCalled()
    if (legacy) {
      expect(existsSync(getTokensPath())).toBe(false)
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Logged out'))
    } else {
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Not logged in.'))
    }
    expect(manager.getAccountEmails()).toEqual([other])
    expect(manager.getTokens(other)).toEqual({ ...tokens, email: other })
  })

  it('still fails when an explicit account matches a missing active directory', () => {
    manager.addAccount({ ...tokens, email }, email)
    storage.deleteAccount(email)

    logoutCommand({}, email)

    expect(process.exitCode).toBe(1)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not found'))
  })

  it('preserves a legacy login for another address', () => {
    manager.addAccount({ ...tokens, email }, email)
    writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, email: other }))

    logoutCommand({}, email)

    expect(manager.hasAccount(email)).toBe(false)
    expect(loadLegacyTokens()?.email).toBe(other)
  })

  it.each([false, true])('reports a failed legacy deletion with all=%s', all => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify(tokens))
    vi.mocked(unlinkSync).mockImplementationOnce(() => { throw new Error('denied') })

    logoutCommand({ all })

    expect(process.exitCode).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('tokens.json'))
    expect(console.log).not.toHaveBeenCalled()
    expect(loadLegacyTokens()).toEqual(tokens)
  })

  it.each([false, true])('keeps the account when its legacy copy cannot be deleted with all=%s', all => {
    manager.addAccount({ ...tokens, email }, email)
    writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, email }))
    vi.mocked(unlinkSync).mockImplementationOnce(() => { throw new Error('denied') })

    logoutCommand({ all })

    expect(process.exitCode).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('tokens.json'))
    expect(manager.hasAccount(email)).toBe(true)
    expect(manager.getActiveEmail()).toBe(email)
    expect(loadLegacyTokens()?.email).toBe(email)
  })

  it('reports a damaged config before removing either copy with --all', () => {
    manager.addAccount({ ...tokens, email }, email)
    writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, email }))
    writeFileSync(getGlobalConfigPath(), '{')

    logoutCommand({ all: true })

    expect(process.exitCode).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('config.json'))
    expect(manager.hasAccount(email)).toBe(true)
    expect(loadLegacyTokens()?.email).toBe(email)
  })

  it.each(['logout', 'logout email', 'logout --all', 'accounts remove'])('reports a failed removal with %s', command => {
    manager.addAccount({ ...tokens, email: other }, other)
    manager.addAccount({ ...tokens, email }, email)
    writeFileSync(getTokensPath(), JSON.stringify(tokens))
    const remove = storage.deleteAccount
    vi.spyOn(storage, 'deleteAccount').mockImplementation(address => address !== email && remove(address))

    if (command === 'accounts remove') removeAccountCommand(email, { force: true })
    else logoutCommand({ all: command === 'logout --all' }, command === 'logout email' ? email : undefined)

    expect(process.exitCode).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(email))
    expect(console.log).not.toHaveBeenCalled()
    expect(manager.hasAccount(other)).toBe(command !== 'logout --all')
    expect(existsSync(getTokensPath())).toBe(false)
    expect(manager.getActiveEmail()).toBe(email)
  })
})
