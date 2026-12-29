/**
 * Account storage - file-based operations for multi-account
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync
} from 'node:fs'
import { basename, join } from 'node:path'
import { getAccountsDir, getAccountDir, getTokensPath } from '../core/env.js'
import { writeJsonAtomic } from '../core/files.js'
import { debug, warn } from '../core/logger.js'
import type { StoredTokens } from '../quota/types.js'
import type { AccountMetadata, AccountStatus, CachedQuota } from './types.js'

const migratedDirs = new Set<string>()

function readAccountDirs(accountsDir: string): string[] {
  try {
    return readdirSync(accountsDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => join(accountsDir, entry.name))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

function readStoredEmail(dir: string): string | undefined {
  for (const file of ['metadata.json', 'tokens.json']) {
    try {
      const email = JSON.parse(readFileSync(join(dir, file), 'utf-8'))?.email
      if (typeof email === 'string' && email) return email
    } catch (err) {
      if (err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw err
    }
  }
}

// A legacy directory may occupy the name of a different account about to be added.
function migrateAccountDirs(): void {
  const accountsDir = getAccountsDir()
  if (migratedDirs.has(accountsDir)) return

  for (const dir of readAccountDirs(accountsDir)) {
    const email = readStoredEmail(dir)
    if (!email) continue

    const target = getAccountDir(email)
    if (target === dir) continue
    if (lstatSync(target, { throwIfNoEntry: false })) {
      // Another command may have renamed it since the read.
      if (existsSync(dir)) warn(`Leaving ${dir} in place because ${target} already exists`)
      continue
    }

    try {
      renameSync(dir, target)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  migratedDirs.add(accountsDir)
}

/**
 * Ensure accounts directory exists
 */
export function ensureAccountsDir(): void {
  const dir = getAccountsDir()
  if (!existsSync(dir)) {
    debug('accounts-storage', `Creating accounts directory: ${dir}`)
    mkdirSync(dir, { recursive: true })
  }
}

/**
 * Ensure specific account directory exists
 */
export function ensureAccountDir(email: string): void {
  migrateAccountDirs()
  ensureAccountsDir()
  const dir = getAccountDir(email)
  if (!existsSync(dir)) {
    debug('accounts-storage', `Creating account directory: ${dir}`)
    mkdirSync(dir, { recursive: true })
  }
}

/**
 * Check if an account exists
 */
export function accountExists(email: string): boolean {
  migrateAccountDirs()
  const dir = getAccountDir(email)
  return existsSync(dir) && existsSync(join(dir, 'tokens.json'))
}

/**
 * List all account directories (by email)
 */
export function listAccountEmails(): string[] {
  migrateAccountDirs()
  return readAccountDirs(getAccountsDir())
    .filter(dir => statSync(join(dir, 'tokens.json'), { throwIfNoEntry: false })?.isFile())
    .map(dir => decodeURIComponent(basename(dir)))
}

// ============================================================
// Token operations
// ============================================================

const EXPIRY_BUFFER_MS = 5 * 60 * 1000

export function getTokenStatus(tokens: StoredTokens | null): AccountStatus {
  if (!tokens) return 'invalid'

  const now = Date.now()
  if (tokens.refreshToken) {
    return now >= tokens.expiresAt - EXPIRY_BUFFER_MS ? 'expired' : 'valid'
  }
  return now >= tokens.expiresAt ? 'invalid' : 'valid'
}

export function parseStoredTokens(record: Record<string, unknown> | null): StoredTokens | null {
  const { accessToken, refreshToken = '', expiresAt, email, projectId } = record ?? {}
  if (typeof accessToken !== 'string' || !accessToken ||
      typeof refreshToken !== 'string' || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
    return null
  }

  const tokens: StoredTokens = { accessToken, refreshToken, expiresAt }
  if (typeof email === 'string') tokens.email = email
  if (typeof projectId === 'string') tokens.projectId = projectId
  return tokens
}

export function updateStoredTokens(
  email: string | null,
  update: (current: StoredTokens) => Partial<StoredTokens> | undefined
): StoredTokens | null {
  const path = email ? join(getAccountDir(email), 'tokens.json') : getTokensPath()
  try {
    const record = JSON.parse(readFileSync(path, 'utf-8'))
    const current = parseStoredTokens(record)
    if (!current) return null
    const changes = update(current)
    if (!changes) return current

    if (!existsSync(path)) return null
    writeJsonAtomic(path, { ...record, ...changes }, 0o600)
    return { ...current, ...changes }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/**
 * Save tokens for an account
 */
export function saveAccountTokens(email: string, tokens: StoredTokens): void {
  ensureAccountDir(email)
  const path = join(getAccountDir(email), 'tokens.json')
  
  debug('accounts-storage', `Saving tokens for ${email}`)
  writeJsonAtomic(path, tokens, 0o600)
}

/**
 * Load tokens for an account
 */
export function loadAccountTokens(email: string): StoredTokens | null {
  migrateAccountDirs()
  const path = join(getAccountDir(email), 'tokens.json')
  
  if (!existsSync(path)) {
    debug('accounts-storage', `No tokens file for ${email}`)
    return null
  }
  
  try {
    const content = readFileSync(path, 'utf-8')
    return parseStoredTokens(JSON.parse(content))
  } catch (err) {
    debug('accounts-storage', `Failed to parse tokens for ${email}`, err)
    return null
  }
}

// ============================================================
// Metadata operations
// ============================================================

/**
 * Save metadata for an account
 */
export function saveAccountMetadata(email: string, metadata: AccountMetadata): void {
  ensureAccountDir(email)
  const path = join(getAccountDir(email), 'metadata.json')
  
  debug('accounts-storage', `Saving metadata for ${email}`)
  writeJsonAtomic(path, metadata, 0o600)
}

/**
 * Load metadata for an account
 */
export function loadAccountMetadata(email: string): AccountMetadata | null {
  migrateAccountDirs()
  const path = join(getAccountDir(email), 'metadata.json')
  
  if (!existsSync(path)) {
    return null
  }
  
  try {
    const content = readFileSync(path, 'utf-8')
    return JSON.parse(content) as AccountMetadata
  } catch (err) {
    debug('accounts-storage', `Failed to parse metadata for ${email}`, err)
    return null
  }
}

/**
 * Update lastUsed timestamp for an account
 */
export function updateLastUsed(email: string): void {
  const metadata = loadAccountMetadata(email)
  if (metadata) {
    metadata.lastUsed = new Date().toISOString()
    // A concurrent logout may have removed the directory since the read.
    writeJsonAtomic(join(getAccountDir(email), 'metadata.json'), metadata, 0o600)
  }
}

// ============================================================
// Cache operations
// ============================================================

// Versions up to 0.3.1 cached figures without a version and without today's checks. Those files are ignored.
const CACHE_VERSION = 1

/**
 * Save cached quota for an account
 */
export function saveAccountCache(email: string, cache: CachedQuota): void {
  migrateAccountDirs()
  const path = join(getAccountDir(email), 'cache.json')
  
  debug('accounts-storage', `Saving cache for ${email}`)
  writeJsonAtomic(path, { version: CACHE_VERSION, ...cache }, 0o600)
}

/**
 * Load cached quota for an account
 */
export function loadAccountCache(email: string): CachedQuota | null {
  migrateAccountDirs()
  const path = join(getAccountDir(email), 'cache.json')
  
  if (!existsSync(path)) {
    return null
  }
  
  try {
    const content = readFileSync(path, 'utf-8')
    const { version, ...cache } = JSON.parse(content) as CachedQuota & { version?: number }
    if (version !== CACHE_VERSION) return null
    if (typeof cache?.cachedAt !== 'string' || !Number.isFinite(cache.ttl) || cache.ttl < 0) return null

    const data = cache.data
    if (!Array.isArray(data?.models) || typeof data.timestamp !== 'string') return null
    for (const model of data.models) {
      if (typeof model?.label !== 'string') return null
      const value = model.remainingPercentage
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) return null
    }

    if (data.quotaGroups !== undefined) {
      if (!Array.isArray(data.quotaGroups)) return null
      for (const group of data.quotaGroups) {
        if (typeof group?.displayName !== 'string' || !Array.isArray(group.buckets)) return null
        for (const bucket of group.buckets) {
          if (bucket?.window !== '5h' && bucket?.window !== 'weekly') return null
          const value = bucket.remainingPercentage
          if (!Number.isFinite(value) || value < 0 || value > 100) return null
        }
      }
    }

    const credits = data.promptCredits
    if (credits !== undefined && (
      !Number.isFinite(credits?.available) || !Number.isFinite(credits?.monthly) ||
      !Number.isFinite(credits?.usedPercentage) || !Number.isFinite(credits?.remainingPercentage)
    )) return null
    return cache
  } catch (err) {
    debug('accounts-storage', `Failed to parse cache for ${email}`, err)
    return null
  }
}

/**
 * Delete cache for an account
 */
export function deleteAccountCache(email: string): void {
  migrateAccountDirs()
  const path = join(getAccountDir(email), 'cache.json')
  
  if (existsSync(path)) {
    try {
      rmSync(path)
      debug('accounts-storage', `Deleted cache for ${email}`)
    } catch (err) {
      debug('accounts-storage', `Failed to delete cache for ${email}`, err)
    }
  }
}

// ============================================================
// Account deletion
// ============================================================

export function deleteLegacyTokens(account?: Partial<StoredTokens>): boolean {
  const path = getTokensPath()
  try {
    if (account) {
      const legacy = JSON.parse(readFileSync(path, 'utf-8'))
      // A legacy login without an email can only be identified by its credentials during migration.
      const matches = legacy?.email
        ? legacy.email === account.email
        : (account.accessToken && legacy?.accessToken === account.accessToken) ||
          (account.refreshToken && legacy?.refreshToken === account.refreshToken)
      if (!matches) return false
    }
    unlinkSync(path)
    return true
  } catch (err) {
    if (err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw new Error(`Could not remove ${path}`, { cause: err })
  }
}

/**
 * Delete an account and all its data
 */
export function deleteAccount(email: string): boolean {
  migrateAccountDirs()
  const dir = getAccountDir(email)
  
  if (!existsSync(dir)) {
    debug('accounts-storage', `Account ${email} does not exist`)
    return false
  }
  
  try {
    rmSync(dir, { recursive: true, force: true })
    debug('accounts-storage', `Deleted account ${email}`)
    return true
  } catch (err) {
    debug('accounts-storage', `Failed to delete account ${email}`, err)
    return false
  }
}
