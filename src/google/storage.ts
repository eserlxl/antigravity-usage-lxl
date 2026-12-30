/**
 * Legacy token loading and storage path info
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTokensPath, getConfigDir, getAccountsDir } from '../core/env.js'
import { debug } from '../core/logger.js'
import { maskEmail } from '../core/mask.js'
import { getActiveAccountEmail } from '../accounts/config.js'
import { parseStoredTokens, accountExists } from '../accounts/storage.js'
import type { StoredTokens } from '../quota/types.js'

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
