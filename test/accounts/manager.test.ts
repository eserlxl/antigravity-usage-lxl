/**
 * Tests for account manager
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AccountManager, getAccountManager } from '../../src/accounts/manager.js'
import * as storage from '../../src/accounts/storage.js'
import { getAccountDir, getAccountsDir, getGlobalConfigPath, getTokensPath } from '../../src/core/env.js'
import type { StoredTokens } from '../../src/quota/types.js'

const createTestTokens = (email: string): StoredTokens => ({
  accessToken: `access-${email}`,
  refreshToken: `refresh-${email}`,
  expiresAt: Date.now() + 3600000, // 1 hour from now
  email
})

describe('accounts/manager', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    AccountManager.resetInstance()
  })

  describe('getAccountManager', () => {
    it('should return singleton instance', () => {
      const manager1 = getAccountManager()
      const manager2 = getAccountManager()
      expect(manager1).toBe(manager2)
    })
  })

  describe('getRefreshToken', () => {
    const email = 'test@example.com'

    it.each([
      ['current', 'current'],
      ['', 'legacy'],
      ['  ', 'legacy']
    ])('prefers the account token "%s" when usable and falls back to legacy storage', (refreshToken, expected) => {
      storage.saveAccountTokens(email, { ...createTestTokens(email), refreshToken })
      writeFileSync(getTokensPath(), JSON.stringify({ ...createTestTokens(email), refreshToken: 'legacy' }))

      expect(getAccountManager().getRefreshToken(email)).toBe(expected)
    })

    it.each(['other@example.com', undefined])('ignores a legacy login with email %s', legacyEmail => {
      mkdirSync(getAccountsDir(), { recursive: true })
      writeFileSync(getTokensPath(), JSON.stringify({ ...createTestTokens(email), email: legacyEmail }))

      expect(getAccountManager().getRefreshToken(email)).toBeUndefined()
    })

    it('ignores a token of another account in the directory', () => {
      storage.saveAccountTokens(email, createTestTokens('other@example.com'))

      expect(getAccountManager().getRefreshToken(email)).toBeUndefined()
    })
  })

  describe('addAccount', () => {
    const plus = 'name+team@example.com'
    const underscore = 'name_team@example.com'

    it('should leave account files unchanged when the config is damaged', () => {
      const manager = getAccountManager()
      const existingEmail = 'existing@example.com'
      const newEmail = 'new@example.com'
      const original = createTestTokens(existingEmail)
      manager.addAccount(original, existingEmail)
      const metadataPath = join(getAccountDir(existingEmail), 'metadata.json')
      const tokensPath = join(getAccountDir(existingEmail), 'tokens.json')
      const metadata = readFileSync(metadataPath, 'utf-8')
      const tokens = readFileSync(tokensPath, 'utf-8')
      writeFileSync(getGlobalConfigPath(), '{')
      vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(() => manager.addAccount(createTestTokens(newEmail), newEmail)).toThrow('Cannot read config file')
      expect(existsSync(getAccountDir(newEmail))).toBe(false)
      expect(() => manager.addAccount({ ...original, accessToken: 'replacement' }, existingEmail)).toThrow('Cannot read config file')
      expect(readFileSync(tokensPath, 'utf-8')).toBe(tokens)
      expect(readFileSync(metadataPath, 'utf-8')).toBe(metadata)
    })

    it.each([
      [plus, underscore],
      [underscore, plus]
    ])('should keep both accounts when adding %s first', (first, second) => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens(first), first)
      manager.addAccount(createTestTokens(second), second)

      expect(manager.getAccountEmails().sort()).toEqual([plus, underscore])
      for (const email of [plus, underscore]) {
        expect(manager.getAccountInfo(email)?.tokens?.accessToken).toBe(`access-${email}`)
        expect(storage.loadAccountMetadata(email)?.email).toBe(email)
      }
    })

    it('should move a legacy plus account before writing the underscore account', () => {
      const dir = join(getAccountsDir(), underscore)
      mkdirSync(dir, { recursive: true })
      const original = createTestTokens(plus)
      writeFileSync(join(dir, 'tokens.json'), JSON.stringify(original))
      writeFileSync(join(dir, 'metadata.json'), JSON.stringify({ email: plus }))

      const manager = getAccountManager()
      const added = createTestTokens(underscore)
      manager.addAccount(added, underscore)

      expect(manager.getTokens(plus)).toEqual(original)
      expect(manager.getTokens(underscore)).toEqual(added)
      expect(manager.getAccountEmails().sort()).toEqual([plus, underscore])
    })

    it('should add a new account', () => {
      const manager = getAccountManager()
      const tokens = createTestTokens('test@example.com')
      
      manager.addAccount(tokens, 'test@example.com')
      
      expect(manager.hasAccount('test@example.com')).toBe(true)
      expect(manager.getActiveEmail()).toBe('test@example.com')
    })

    it('should keep the original addedAt when signing in again', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      const addedAt = '2020-01-01T00:00:00.000Z'
      manager.addAccount(createTestTokens(email), email)
      storage.saveAccountMetadata(email, { email, addedAt, lastUsed: addedAt })

      manager.addAccount(createTestTokens(email), email)

      const metadata = storage.loadAccountMetadata(email)
      expect(metadata?.addedAt).toBe(addedAt)
      expect(metadata?.lastUsed).not.toBe(addedAt)
    })

    it.each(['test@example.com', 'other@example.com'])('should remove only a legacy login of the same account (%s)', legacyEmail => {
      const email = 'test@example.com'
      mkdirSync(getAccountsDir(), { recursive: true })
      writeFileSync(getTokensPath(), JSON.stringify(createTestTokens(legacyEmail)))
      getAccountManager().addAccount(createTestTokens(email), email)
      expect(existsSync(getTokensPath())).toBe(legacyEmail !== email)
    })

    it('should keep the new login when the legacy file cannot be removed', () => {
      const email = 'test@example.com'
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mkdirSync(getTokensPath(), { recursive: true })
      const manager = getAccountManager()
      manager.addAccount(createTestTokens(email), email)
      expect(manager.getActiveEmail()).toBe(email)
      expect(warn).toHaveBeenCalledOnce()
    })

    it('should set first account as active', () => {
      const manager = getAccountManager()
      
      manager.addAccount(createTestTokens('first@example.com'), 'first@example.com')
      expect(manager.getActiveEmail()).toBe('first@example.com')
      
      manager.addAccount(createTestTokens('second@example.com'), 'second@example.com')
      // Second account is set as active after add (per current implementation)
      expect(manager.getActiveEmail()).toBe('second@example.com')
    })
  })

  describe('getAccountEmails', () => {
    it('should return empty array when no accounts', () => {
      const manager = getAccountManager()
      expect(manager.getAccountEmails()).toEqual([])
    })

    it('should return list of account emails', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('user1@example.com'), 'user1@example.com')
      manager.addAccount(createTestTokens('user2@example.com'), 'user2@example.com')
      
      const emails = manager.getAccountEmails()
      expect(emails).toContain('user1@example.com')
      expect(emails).toContain('user2@example.com')
    })
  })

  describe('setActiveAccount', () => {
    it('should switch active account', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('first@example.com'), 'first@example.com')
      manager.addAccount(createTestTokens('second@example.com'), 'second@example.com')
      
      const switched = manager.setActiveAccount('first@example.com')
      
      expect(switched).toBe(true)
      expect(manager.getActiveEmail()).toBe('first@example.com')
    })

    it('should return false for non-existent account', () => {
      const manager = getAccountManager()
      const switched = manager.setActiveAccount('nonexistent@example.com')
      expect(switched).toBe(false)
    })
  })

  describe('removeAccount', () => {
    it('should keep both copies when the config cannot be updated', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      const tokens = createTestTokens(email)
      manager.addAccount(tokens, email)
      writeFileSync(getTokensPath(), JSON.stringify(tokens))
      writeFileSync(getGlobalConfigPath(), '{')
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})

      expect(manager.removeAccount(email)).toBe(false)
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('config.json'))
      expect(manager.getTokens(email)).toEqual(tokens)
      expect(JSON.parse(readFileSync(getTokensPath(), 'utf-8'))).toEqual(tokens)
      expect(readFileSync(getGlobalConfigPath(), 'utf-8')).toBe('{')
    })

    it('should remove the legacy copy first and keep the account active if directory removal fails', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      manager.addAccount(createTestTokens(email), email)
      writeFileSync(getTokensPath(), JSON.stringify(createTestTokens(email)))
      vi.spyOn(storage, 'deleteAccount').mockImplementationOnce(() => {
        expect(existsSync(getTokensPath())).toBe(false)
        expect(manager.getActiveEmail()).toBe(email)
        return false
      })

      expect(manager.removeAccount(email)).toBe(false)
      expect(storage.deleteAccount).toHaveBeenCalledWith(email)
      expect(manager.getActiveEmail()).toBe(email)
    })

    it('should remove an account', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('test@example.com'), 'test@example.com')
      
      expect(manager.hasAccount('test@example.com')).toBe(true)
      
      const removed = manager.removeAccount('test@example.com')
      
      expect(removed).toBe(true)
      expect(manager.hasAccount('test@example.com')).toBe(false)
    })

    it('should set next account as active when removing active', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('first@example.com'), 'first@example.com')
      manager.addAccount(createTestTokens('second@example.com'), 'second@example.com')
      manager.setActiveAccount('first@example.com')
      
      manager.removeAccount('first@example.com')
      
      expect(manager.getActiveEmail()).toBe('second@example.com')
    })
  })

  describe('removeAllAccounts', () => {
    it('should remove all accounts', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('user1@example.com'), 'user1@example.com')
      manager.addAccount(createTestTokens('user2@example.com'), 'user2@example.com')
      
      expect(manager.removeAllAccounts()).toEqual({ removed: 2, failed: [] })
      expect(manager.getAccountEmails()).toEqual([])
      expect(manager.getActiveEmail()).toBeNull()
    })

    it('should report failures and activate a remaining account', () => {
      const manager = getAccountManager()
      const remaining = 'one@example.com'
      const active = 'two@example.com'
      manager.addAccount(createTestTokens(remaining), remaining)
      manager.addAccount(createTestTokens(active), active)
      const remove = storage.deleteAccount
      vi.spyOn(storage, 'deleteAccount').mockImplementation(email => email !== remaining && remove(email))

      expect(manager.removeAllAccounts()).toEqual({ removed: 1, failed: [remaining] })
      expect(manager.getAccountEmails()).toEqual([remaining])
      expect(manager.getActiveEmail()).toBe(remaining)
    })
  })

  describe('getAccountStatus', () => {
    it('should keep a token with no refresh token valid until expiry', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      const tokens = { ...createTestTokens(email), refreshToken: '', expiresAt: Date.now() + 240_000 }
      manager.addAccount(tokens, email)
      expect(manager.getAccountStatus(email)).toBe('valid')

      storage.saveAccountTokens(email, { ...tokens, expiresAt: Date.now() })
      expect(manager.getAccountStatus(email)).toBe('invalid')
    })

    it('should return valid for fresh tokens', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('test@example.com'), 'test@example.com')
      
      expect(manager.getAccountStatus('test@example.com')).toBe('valid')
    })

    it('should return expired for old tokens', () => {
      const manager = getAccountManager()
      const tokens: StoredTokens = {
        accessToken: 'test',
        refreshToken: 'test',
        expiresAt: Date.now() - 1000, // Expired
        email: 'test@example.com'
      }
      manager.addAccount(tokens, 'test@example.com')
      
      expect(manager.getAccountStatus('test@example.com')).toBe('expired')
    })

    it('should return invalid for non-existent account', () => {
      const manager = getAccountManager()
      expect(manager.getAccountStatus('nonexistent@example.com')).toBe('invalid')
    })
  })

  describe('getAccountInfo', () => {
    it('should derive status from one token read without loading metadata or cache', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      const tokens = { ...createTestTokens(email), expiresAt: Date.now() + 240_000 }
      manager.addAccount(tokens, email)
      const loadTokens = vi.spyOn(storage, 'loadAccountTokens')
      const loadMetadata = vi.spyOn(storage, 'loadAccountMetadata')
      const loadCache = vi.spyOn(storage, 'loadAccountCache')

      expect(manager.getAccountInfo(email)).toEqual({ email, isActive: true, tokens, status: 'expired' })
      expect(loadTokens).toHaveBeenCalledOnce()
      expect(loadMetadata).not.toHaveBeenCalled()
      expect(loadCache).not.toHaveBeenCalled()
    })
  })

  describe('getAccountSummaries', () => {
    it('shows credits only from a fresh cache for the account', () => {
      const manager = getAccountManager()
      const email = 'test@example.com'
      manager.addAccount(createTestTokens(email), email)
      const cachedAt = new Date().toISOString()
      const data = {
        method: 'google' as const, email, timestamp: cachedAt, models: [],
        promptCredits: { monthly: 100, available: 75, usedPercentage: 0.25, remainingPercentage: 0.75 }
      }

      storage.saveAccountCache(email, { cachedAt, ttl: 300, data })
      expect(manager.getAccountSummaries()[0].cachedCredits).toEqual({ used: 25, limit: 100 })
      storage.saveAccountCache(email, { cachedAt, ttl: 0, data })
      expect(manager.getAccountSummaries()[0].cachedCredits).toBeNull()
      storage.saveAccountCache(email, { cachedAt, ttl: 300, data: { ...data, email: 'other@example.com' } })
      expect(manager.getAccountSummaries()[0].cachedCredits).toBeNull()
    })

    it('should return summaries for all accounts', () => {
      const manager = getAccountManager()
      manager.addAccount(createTestTokens('user1@example.com'), 'user1@example.com')
      manager.addAccount(createTestTokens('user2@example.com'), 'user2@example.com')
      manager.setActiveAccount('user1@example.com')
      
      const summaries = manager.getAccountSummaries()
      
      expect(summaries.length).toBe(2)
      
      const user1 = summaries.find(s => s.email === 'user1@example.com')
      expect(user1).toBeDefined()
      expect(user1?.isActive).toBe(true)
      expect(user1?.status).toBe('valid')
      
      const user2 = summaries.find(s => s.email === 'user2@example.com')
      expect(user2).toBeDefined()
      expect(user2?.isActive).toBe(false)
    })
  })
})
