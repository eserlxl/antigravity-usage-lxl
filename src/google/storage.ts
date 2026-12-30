/**
 * Token storage - file-based implementation
 * 
 * This module provides backward-compatible token storage.
 * It routes to the active account in the new multi-account structure.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getTokensPath, getConfigDir, getAccountsDir } from '../core/env.js'
import { writeJsonAtomic } from '../core/files.js'
import { debug } from '../core/logger.js'
import { maskEmail } from '../core/mask.js'
import { 
  getActiveAccountEmail,
  setActiveAccountEmail
} from '../accounts/config.js'
import {
  saveAccountTokens,
  loadAccountTokens,
  parseStoredTokens,
  deleteLegacyTokens,
  deleteAccount,
  accountExists
} from '../accounts/storage.js'
import type { StoredTokens } from '../quota/types.js'

/**
 * Save tokens to disk
 * Routes to active account in multi-account structure
 */
export function saveTokens(tokens: StoredTokens): void {
  const email = tokens.email
  
  if (!email) {
    // Fallback to legacy storage if no email
    const path = getTokensPath()
    const dir = dirname(path)
    
    debug('storage', `Saving tokens to legacy path ${path}`)
    
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    
    writeJsonAtomic(path, tokens, 0o600)
    return
  }
  
  // Use multi-account storage
  debug('storage', `Saving tokens for account ${email}`)
  saveAccountTokens(email, tokens)
  
  // Set as active if no active account
  if (!getActiveAccountEmail()) {
    setActiveAccountEmail(email)
  }
  deleteLegacyTokens(tokens)
}

/**
 * Load tokens from disk
 * First tries active account, then falls back to legacy path
 */
export function loadTokens(): StoredTokens | null {
  // Try active account first
  const activeEmail = getActiveAccountEmail()
  
  if (activeEmail) {
    const tokens = loadAccountTokens(activeEmail)
    if (tokens) {
      debug('storage', `Loaded tokens for active account ${activeEmail}`)
      return tokens
    }
  }
  
  return loadLegacyTokens()
}

export function loadLegacyTokens(): StoredTokens | null {
  const legacyPath = getTokensPath()
  
  debug('storage', `Loading tokens from legacy path ${legacyPath}`)
  
  if (!existsSync(legacyPath)) {
    debug('storage', 'No tokens file found')
    return null
  }
  
  try {
    const content = readFileSync(legacyPath, 'utf-8')
    const tokens = parseStoredTokens(JSON.parse(content))
    if (tokens) debug('storage', 'Tokens loaded successfully from legacy path')
    return tokens
  } catch (err) {
    debug('storage', 'Failed to parse tokens file', err)
    return null
  }
}

/**
 * Delete stored tokens
 * Removes active account in multi-account structure
 */
export function deleteTokens(): boolean {
  const activeEmail = getActiveAccountEmail()
  
  if (activeEmail && accountExists(activeEmail)) {
    debug('storage', `Deleting account ${activeEmail}`)
    return deleteAccount(activeEmail)
  }
  
  try {
    return deleteLegacyTokens()
  } catch (err) {
    debug('storage', 'Failed to delete tokens', err)
    return false
  }
}

/**
 * Check if tokens exist
 */
export function hasTokens(): boolean {
  // Check active account
  const activeEmail = getActiveAccountEmail()
  if (activeEmail && accountExists(activeEmail)) {
    return true
  }
  
  // Fallback to legacy
  return existsSync(getTokensPath())
}

/**
 * Get config directory info for the doctor command, whose output people share: the address in the path is masked
 */
export function getStorageInfo(): { configDir: string; tokensPath: string; exists: boolean } {
  const configDir = getConfigDir()
  const activeEmail = getActiveAccountEmail()
  
  // Prefer active account path
  let tokensPath: string
  let exists: boolean
  
  if (activeEmail) {
    tokensPath = join(getAccountsDir(), maskEmail(activeEmail), 'tokens.json')
    exists = accountExists(activeEmail)
  } else {
    tokensPath = getTokensPath()
    exists = existsSync(tokensPath)
  }
  
  return {
    configDir,
    tokensPath,
    exists
  }
}
