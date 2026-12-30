/**
 * Account manager - orchestrates multi-account operations
 */

import { debug, warn, error as logError } from '../core/logger.js'
import { loadLegacyTokens } from '../google/storage.js'
import { 
  listAccountEmails, 
  loadAccountTokens, 
  saveAccountTokens,
  getTokenStatus,
  loadAccountMetadata,
  saveAccountMetadata,
  accountExists,
  deleteLegacyTokens,
  deleteAccount as deleteAccountDir,
  updateLastUsed
} from './storage.js'
import {
  loadConfig,
  saveConfig,
  getActiveAccountEmail, 
  setActiveAccountEmail 
} from './config.js'
import { loadCache } from './cache.js'
import type { StoredTokens } from '../quota/types.js'
import type { 
  AccountInfo, 
  AccountMetadata, 
  AccountStatus, 
  AccountSummary 
} from './types.js'

/**
 * Account Manager - singleton class for managing multiple accounts
 */
export class AccountManager {
  private static instance: AccountManager | null = null
  
  private constructor() {}
  
  static getInstance(): AccountManager {
    if (!AccountManager.instance) {
      AccountManager.instance = new AccountManager()
    }
    return AccountManager.instance
  }
  
  /**
   * Reset instance (for testing)
   */
  static resetInstance(): void {
    AccountManager.instance = null
  }
  
  /**
   * Get all account emails
   */
  getAccountEmails(): string[] {
    return listAccountEmails()
  }
  
  /**
   * Get active account email
   */
  getActiveEmail(): string | null {
    return getActiveAccountEmail()
  }
  
  /**
   * Set active account
   */
  setActiveAccount(email: string): boolean {
    if (!accountExists(email)) {
      debug('account-manager', `Account ${email} does not exist`)
      return false
    }
    
    setActiveAccountEmail(email)
    updateLastUsed(email)
    debug('account-manager', `Switched to account ${email}`)
    return true
  }
  
  /**
   * Check if an account exists
   */
  hasAccount(email: string): boolean {
    return accountExists(email)
  }
  
  /**
   * Get account status
   */
  getAccountStatus(email: string): AccountStatus {
    return getTokenStatus(loadAccountTokens(email))
  }
  
  /**
   * Get detailed account info
   */
  getAccountInfo(email: string): AccountInfo | null {
    if (!accountExists(email)) {
      return null
    }
    
    const activeEmail = getActiveAccountEmail()
    const tokens = loadAccountTokens(email)
    
    return {
      email,
      isActive: email === activeEmail,
      tokens,
      status: getTokenStatus(tokens)
    }
  }
  
  /**
   * Get account summaries for list display
   */
  getAccountSummaries(): AccountSummary[] {
    const emails = this.getAccountEmails()
    const activeEmail = getActiveAccountEmail()
    
    return emails.map(email => {
      const metadata = loadAccountMetadata(email)
      const cache = loadCache(email)
      const status = this.getAccountStatus(email)
      
      // Extract credits from cache if available
      let cachedCredits: { used: number; limit: number } | null = null
      if (cache?.valid && cache.snapshot.promptCredits) {
        const pc = cache.snapshot.promptCredits
        cachedCredits = {
          used: pc.monthly - pc.available,
          limit: pc.monthly
        }
      }
      
      return {
        email,
        isActive: email === activeEmail,
        status,
        lastUsed: metadata?.lastUsed || null,
        cachedCredits
      }
    })
  }
  
  /**
   * Add a new account after successful OAuth
   */
  addAccount(tokens: StoredTokens, email: string): void {
    debug('account-manager', `Adding account ${email}`)

    // A config that cannot be saved must stop the login before it writes the account.
    saveConfig(loadConfig())
    
    // Save tokens
    saveAccountTokens(email, tokens)
    
    // Create metadata
    const now = new Date().toISOString()
    const metadata: AccountMetadata = {
      email,
      addedAt: loadAccountMetadata(email)?.addedAt ?? now,
      lastUsed: now
    }
    saveAccountMetadata(email, metadata)
    
    // Set as active account
    setActiveAccountEmail(email)

    try {
      deleteLegacyTokens({ ...tokens, email })
    } catch (err) {
      // The new login is saved, so a leftover copy must not turn it into a failure.
      warn((err as Error).message)
    }
    
    debug('account-manager', `Account ${email} added and set as active`)
  }
  
  /**
   * Remove an account
   */
  removeAccount(email: string): boolean {
    if (!accountExists(email)) {
      debug('account-manager', `Account ${email} does not exist`)
      return false
    }
    
    const config = loadConfig()
    try {
      // Reads can fall back to defaults, so verify the config can be saved before deleting credentials.
      saveConfig(config)
      deleteLegacyTokens({ ...loadAccountTokens(email), email })
    } catch (err) {
      logError((err as Error).message)
      return false
    }

    if (!deleteAccountDir(email)) return false
    if (email === config.activeAccount) {
      setActiveAccountEmail(this.getAccountEmails()[0] ?? null)
    }
    return true
  }
  
  /**
   * Remove all accounts
   */
  removeAllAccounts(): { removed: number; failed: string[] } {
    const emails = this.getAccountEmails()
    const failed = emails.filter(email => !this.removeAccount(email))
    const active = this.getActiveEmail()
    const remaining = active && failed.includes(active) ? active : failed[0] ?? null
    if (remaining !== active) {
      setActiveAccountEmail(remaining)
    }

    return { removed: emails.length - failed.length, failed }
  }
  
  /**
   * Get tokens for an account
   */
  getTokens(email: string): StoredTokens | null {
    return loadAccountTokens(email)
  }

  getRefreshToken(email: string): string | undefined {
    const account = this.getTokens(email)
    if (account?.refreshToken.trim() && (!account.email || account.email === email)) {
      return account.refreshToken
    }

    // The legacy file has no account directory to identify its owner.
    const legacy = loadLegacyTokens()
    if (legacy?.email === email && legacy.refreshToken.trim()) return legacy.refreshToken
  }
  
  /**
   * Get tokens for active account
   */
  getActiveTokens(): StoredTokens | null {
    const email = getActiveAccountEmail()
    if (!email) {
      return null
    }
    return loadAccountTokens(email)
  }
}

/**
 * Get account manager instance
 */
export function getAccountManager(): AccountManager {
  return AccountManager.getInstance()
}
