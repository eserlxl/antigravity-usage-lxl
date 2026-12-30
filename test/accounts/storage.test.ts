/**
 * Tests for account storage operations
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs, {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { getAccountsDir, getAccountDir, getConfigDir } from '../../src/core/env.js'
import {
  ensureAccountsDir,
  ensureAccountDir,
  accountExists,
  listAccountEmails,
  saveAccountTokens,
  loadAccountTokens,
  saveAccountMetadata,
  loadAccountMetadata,
  updateLastUsed,
  saveAccountCache,
  loadAccountCache,
  deleteAccount
} from '../../src/accounts/storage.js'
import type { StoredTokens } from '../../src/quota/types.js'
import type { AccountMetadata } from '../../src/accounts/types.js'

vi.mock(import('node:fs'), async importOriginal => {
  const fs = await importOriginal()
  return {
    ...fs,
    readFileSync: vi.fn(fs.readFileSync) as typeof fs.readFileSync,
    readdirSync: vi.fn(fs.readdirSync) as unknown as typeof fs.readdirSync,
    writeFileSync: vi.fn(fs.writeFileSync),
    renameSync: vi.fn(fs.renameSync)
  }
})

describe('accounts/storage', () => {
  describe('ensureAccountsDir', () => {
    it('should create accounts directory if it does not exist', () => {
      ensureAccountsDir()
      expect(existsSync(getAccountsDir())).toBe(true)
    })
  })

  describe('ensureAccountDir', () => {
    it('should create account directory', () => {
      ensureAccountDir('test@example.com')
      expect(existsSync(getAccountDir('test@example.com'))).toBe(true)
    })
  })

  describe('accountExists', () => {
    it('should return false for non-existent account', () => {
      expect(accountExists('nonexistent@example.com')).toBe(false)
    })

    it('should return true for existing account with tokens', () => {
      const tokens: StoredTokens = {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + 3600000,
        email: 'test@example.com'
      }
      saveAccountTokens('test@example.com', tokens)
      expect(accountExists('test@example.com')).toBe(true)
    })
  })

  describe('listAccountEmails', () => {
    it('should return empty array when no accounts exist', () => {
      expect(listAccountEmails()).toEqual([])
    })

    it('should report a failure to read the accounts folder', () => {
      mkdirSync(dirname(getConfigDir()), { recursive: true })
      writeFileSync(getConfigDir(), 'not a directory')
      expect(listAccountEmails).toThrow(expect.objectContaining({ code: 'ENOTDIR' }))
    })

    it.runIf(process.platform === 'linux')('should report errors checking the tokens file', () => {
      const email = 'test@example.com'
      ensureAccountDir(email)
      symlinkSync('tokens.json', join(getAccountDir(email), 'tokens.json'))
      expect(listAccountEmails).toThrow(expect.objectContaining({ code: 'ELOOP' }))
    })

    it('should decode directory names even without a stored email', () => {
      const dir = join(getAccountsDir(), 'name%2B%252B@example.com')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'tokens.json'), '{}')

      expect(listAccountEmails()).toEqual(['name+%2B@example.com'])
      expect(existsSync(dir)).toBe(true)
    })

    it('should return list of account emails', () => {
      const tokens: StoredTokens = {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + 3600000
      }
      
      saveAccountTokens('user1@example.com', tokens)
      saveAccountTokens('user2@example.com', tokens)
      
      const emails = listAccountEmails()
      expect(emails).toContain('user1@example.com')
      expect(emails).toContain('user2@example.com')
      expect(emails.length).toBe(2)
    })

    it('should sort account emails whatever the order of the directory is', () => {
      const emails = ['B@example.com', 'a-b@example.com', 'a@example.com', 'z@example.com']
      for (const email of emails) {
        saveAccountTokens(email, { accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: 0 })
      }
      const entries = fs.readdirSync(getAccountsDir(), { withFileTypes: true })
      const unsorted = [2, 0, 3, 1].map(i => entries.find(entry => entry.name === emails[i])!)
      vi.mocked(readdirSync).mockReturnValueOnce(unsorted as unknown as ReturnType<typeof readdirSync>)

      expect(listAccountEmails()).toEqual(emails)
    })
  })

  describe('legacy account directories', () => {
    const email = 'name+team@example.com'
    const oldName = 'name_team@example.com'
    let dir: string

    beforeEach(() => {
      dir = join(getAccountsDir(), oldName)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ email, accessToken: 'original', expiresAt: 123 }))
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should find an account by its token email on the first read', () => {
      expect(loadAccountTokens(email)?.accessToken).toBe('original')
      expect(existsSync(dir)).toBe(false)
    })

    it('should use the metadata email before listing accounts', () => {
      writeFileSync(join(dir, 'metadata.json'), JSON.stringify({ email }))
      writeFileSync(join(dir, 'tokens.json'), '{}')

      expect(listAccountEmails()).toEqual([email])
      expect(loadAccountMetadata(email)?.email).toBe(email)
    })

    it('should move the whole directory before reading the cache', () => {
      const cachedAt = '2026-01-15T10:00:00Z'
      const cache = { cachedAt, ttl: 300, data: { timestamp: cachedAt, method: 'google', models: [] } }
      writeFileSync(join(dir, 'cache.json'), JSON.stringify({ version: 1, ...cache }))
      expect(loadAccountCache(email)).toEqual(cache)
      expect(existsSync(dir)).toBe(false)
    })

    it('should not delete the plus account by its old directory name', () => {
      expect(deleteAccount(oldName)).toBe(false)
      expect(accountExists(email)).toBe(true)
    })

    it('should leave both directories alone and warn once when the destination is taken', () => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const target = join(getAccountsDir(), 'name%2Bteam@example.com')
      mkdirSync(target)
      writeFileSync(join(target, 'tokens.json'), JSON.stringify({ email, accessToken: 'existing', expiresAt: 123 }))

      expect(accountExists(oldName)).toBe(true)
      expect(warning).toHaveBeenCalledOnce()
      expect(loadAccountTokens(email)?.accessToken).toBe('existing')
      expect(loadAccountTokens(oldName)?.accessToken).toBe('original')
      expect(warning).toHaveBeenCalledOnce()
    })

    it.each(['read', 'rename'])('should accept that another command moves the directory at its %s', step => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const target = getAccountDir(email)
      if (step === 'read') {
        const metadata = JSON.stringify({ email })
        vi.mocked(readFileSync).mockImplementationOnce(() => {
          fs.renameSync(dir, target)
          return metadata
        })
      } else {
        vi.mocked(renameSync).mockImplementationOnce((from, to) => {
          fs.renameSync(from, to)
          throw Object.assign(new Error('gone'), { code: 'ENOENT' })
        })
      }

      expect(listAccountEmails()).toEqual([email])
      expect(warning).not.toHaveBeenCalled()
    })
  })

  describe('atomic saves', () => {
    const email = 'test@example.com'
    const tokens = { accessToken: 'old', refreshToken: 'refresh', expiresAt: 123456789 }

    it.each(['write', 'rename'])('should keep the original tokens and clean up after a failed %s', step => {
      saveAccountTokens(email, tokens)
      const dir = getAccountDir(email)
      const path = join(dir, 'tokens.json')
      const original = readFileSync(path)

      if (step === 'write') {
        vi.mocked(writeFileSync).mockImplementationOnce(file => {
          fs.writeFileSync(file, 'partial')
          throw new Error('write failed')
        })
      } else {
        vi.mocked(renameSync).mockImplementationOnce(() => {
          throw new Error('rename failed')
        })
      }

      expect(() => saveAccountTokens(email, { ...tokens, accessToken: 'new' })).toThrow(`${step} failed`)
      expect(readFileSync(path)).toEqual(original)
      expect(readdirSync(dir)).toEqual(['tokens.json'])
    })

    it.runIf(process.platform === 'linux')('should replace each account file with a private file', () => {
      ensureAccountDir(email)
      const now = new Date().toISOString()
      const saves = [
        ['tokens.json', () => saveAccountTokens(email, tokens)],
        ['metadata.json', () => saveAccountMetadata(email, { email, addedAt: now, lastUsed: now })],
        ['cache.json', () => saveAccountCache(email, { cachedAt: now, ttl: 300, data: null })]
      ] as const

      for (const [file, save] of saves) {
        const path = join(getAccountDir(email), file)
        writeFileSync(path, '{}')
        const original = statSync(path)
        save()
        const updated = statSync(path)
        expect(updated.ino).not.toBe(original.ino)
        expect(updated.mode & 0o777).toBe(0o600)
      }
    })
  })

  describe('saveAccountTokens / loadAccountTokens', () => {
    it.each([
      '{}',
      '[]',
      '{"expiresAt":123}',
      '{"accessToken":"","expiresAt":123}',
      '{"accessToken":42,"expiresAt":123}',
      '{"accessToken":"a","refreshToken":null,"expiresAt":123}',
      '{"accessToken":"a","refreshToken":false,"expiresAt":123}',
      '{"accessToken":"a"}',
      '{"accessToken":"a","expiresAt":"123"}',
      '{"accessToken":"a","expiresAt":1e309}'
    ])('should reject invalid tokens %s', content => {
      const email = 'test@example.com'
      ensureAccountDir(email)
      writeFileSync(join(getAccountDir(email), 'tokens.json'), content)
      expect(loadAccountTokens(email)).toBeNull()
    })

    it('should default an absent refresh token and omit non-string optional fields', () => {
      const email = 'test@example.com'
      ensureAccountDir(email)
      writeFileSync(join(getAccountDir(email), 'tokens.json'), JSON.stringify({
        accessToken: 'a', expiresAt: 0, email: 42, projectId: {}
      }))
      expect(loadAccountTokens(email)).toStrictEqual({ accessToken: 'a', refreshToken: '', expiresAt: 0 })
    })

    it('should save and load tokens', () => {
      const tokens: StoredTokens = {
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
        expiresAt: Date.now() + 3600000,
        email: 'test@example.com',
        projectId: 'test-project'
      }
      
      saveAccountTokens('test@example.com', tokens)
      const loaded = loadAccountTokens('test@example.com')
      
      expect(loaded).not.toBeNull()
      expect(loaded?.accessToken).toBe('test-access-token')
      expect(loaded?.refreshToken).toBe('test-refresh-token')
      expect(loaded?.email).toBe('test@example.com')
      expect(loaded?.projectId).toBe('test-project')
    })

    it('should return null for non-existent account', () => {
      expect(loadAccountTokens('nonexistent@example.com')).toBeNull()
    })
  })

  describe('saveAccountMetadata / loadAccountMetadata', () => {
    it('does not recreate an account removed just after reading its metadata', () => {
      const email = 'test@example.com'
      const now = new Date().toISOString()
      const metadata = { email, addedAt: now, lastUsed: now }
      saveAccountMetadata(email, metadata)
      vi.mocked(readFileSync).mockImplementationOnce(() => {
        deleteAccount(email)
        return JSON.stringify(metadata)
      })

      expect(() => updateLastUsed(email)).toThrow(expect.objectContaining({ code: 'ENOENT' }))
      expect(existsSync(getAccountDir(email))).toBe(false)
    })

    it('should save and load metadata', () => {
      const metadata: AccountMetadata = {
        email: 'test@example.com',
        addedAt: '2026-01-15T10:00:00Z',
        lastUsed: '2026-01-15T11:00:00Z'
      }
      
      saveAccountMetadata('test@example.com', metadata)
      const loaded = loadAccountMetadata('test@example.com')
      
      expect(loaded).not.toBeNull()
      expect(loaded?.email).toBe('test@example.com')
      expect(loaded?.addedAt).toBe('2026-01-15T10:00:00Z')
      expect(loaded?.lastUsed).toBe('2026-01-15T11:00:00Z')
    })
  })

  describe('loadAccountCache', () => {
    const email = 'test@example.com'
    const cachedAt = '2026-01-15T10:00:00Z'
    const data = { timestamp: cachedAt, method: 'google', models: [] }
    const group = { displayName: 'Group' }
    const credits = { monthly: 100, available: 80, usedPercentage: 0.2, remainingPercentage: 0.8 }

    beforeEach(() => {
      ensureAccountDir(email)
    })

    function readCache(fields: object) {
      writeFileSync(join(getAccountDir(email), 'cache.json'), JSON.stringify({ version: 1, cachedAt, ttl: 300, data, ...fields }))
      return loadAccountCache(email)
    }

    it.each([
      { version: undefined }, { data: null }, { data: 'invalid' }, { data: {} }, { cachedAt: null }, { ttl: -1 }, { ttl: '300' },
      { data: { ...data, models: {} } }, { data: { ...data, timestamp: { toString: null } } }, { data: { ...data, quotaGroups: {} } }
    ])('ignores malformed cache fields %j', fields => {
      expect(readCache(fields)).toBeNull()
    })

    it.each([
      null, { label: 3 },
      ...[-0.1, 1.1, '0.5', null].map(remainingPercentage => ({ label: 'Model', remainingPercentage }))
    ])('rejects invalid model %j', model => {
      expect(readCache({ data: { ...data, models: [model] } })).toBeNull()
    })

    it.each([
      null, { displayName: 3, buckets: [] }, { ...group, buckets: null }
    ])('rejects invalid group %j', invalid => {
      expect(readCache({ data: { ...data, quotaGroups: [invalid] } })).toBeNull()
    })

    it.each([
      null, { window: 'daily', remainingPercentage: 10 },
      ...[undefined, -1, 101, '50'].map(remainingPercentage => ({ window: '5h', remainingPercentage }))
    ])('rejects invalid bucket %j', bucket => {
      const quotaGroups = [{ ...group, buckets: [bucket] }]
      expect(readCache({ data: { ...data, quotaGroups } })).toBeNull()
    })

    it.each([
      null, {}, { ...credits, monthly: '100' }, { ...credits, remainingPercentage: null }
    ])('rejects invalid prompt credits %j', promptCredits => {
      expect(readCache({ data: { ...data, promptCredits } })).toBeNull()
    })

    it('rejects non-finite prompt credits', () => {
      const record = JSON.stringify({ version: 1, cachedAt, ttl: 300, data: { ...data, promptCredits: credits } })
      writeFileSync(join(getAccountDir(email), 'cache.json'), record)
      expect(loadAccountCache(email)).toEqual({ cachedAt, ttl: 300, data: { ...data, promptCredits: credits } })
      writeFileSync(join(getAccountDir(email), 'cache.json'), record.replace('"available":80', '"available":1e309'))
      expect(loadAccountCache(email)).toBeNull()
    })

    it('accepts omitted model fractions and both ends of each percentage range', () => {
      const models = [
        { label: 'Unknown' }, { label: 'Empty', remainingPercentage: 0 }, { label: 'Full', remainingPercentage: 1 }
      ]
      const buckets = [{ window: '5h', remainingPercentage: 0 }, { window: 'weekly', remainingPercentage: 100 }]
      const snapshot = { ...data, models, quotaGroups: [{ ...group, buckets }], promptCredits: credits }
      expect(readCache({ data: snapshot })?.data).toEqual(snapshot)
    })
  })

  describe('deleteAccount', () => {
    it('should delete account directory', () => {
      const tokens: StoredTokens = {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + 3600000
      }
      saveAccountTokens('test@example.com', tokens)
      
      expect(accountExists('test@example.com')).toBe(true)
      
      const deleted = deleteAccount('test@example.com')
      
      expect(deleted).toBe(true)
      expect(accountExists('test@example.com')).toBe(false)
    })

    it('should return false for non-existent account', () => {
      expect(deleteAccount('nonexistent@example.com')).toBe(false)
    })
  })
})
