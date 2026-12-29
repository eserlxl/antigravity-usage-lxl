/**
 * Token manager with automatic refresh
 * 
 * Updated for multi-account support - can manage tokens for specific accounts
 * or default to the active account.
 */

import { loadLegacyTokens } from './storage.js'
import { refreshAccessToken } from './oauth.js'
import { debug } from '../core/logger.js'
import { NetworkError, NotLoggedInError, TokenRefreshError } from '../core/errors.js'
import { getActiveAccountEmail } from '../accounts/config.js'
import { 
  getTokenStatus,
  loadAccountTokens,
  updateStoredTokens,
  accountExists,
  updateLastUsed
} from '../accounts/storage.js'
import type { AccountStatus } from '../accounts/types.js'
import type { StoredTokens } from '../quota/types.js'

/**
 * Token manager class for handling authentication
 * Can work with active account or a specific account email
 */
export class TokenManager {
  private tokens: StoredTokens | null
  private readonly accountEmail: string | null
  private refreshing?: Promise<void>
  
  constructor(email?: string) {
    this.accountEmail = email || getActiveAccountEmail()
    this.tokens = this.accountEmail ? loadAccountTokens(this.accountEmail) : loadLegacyTokens()
  }
  
  getStatus(): AccountStatus {
    const exists = this.accountEmail ? accountExists(this.accountEmail) : loadLegacyTokens() !== null
    return getTokenStatus(exists ? this.tokens : null)
  }

  isLoggedIn(): boolean {
    return this.getStatus() !== 'invalid'
  }
  
  /**
   * Get the stored email
   */
  getEmail(): string | undefined {
    return this.tokens?.email
  }
  
  /**
   * Get token expiry time
   */
  getExpiresAt(): Date | undefined {
    if (!this.tokens) return undefined
    return new Date(this.tokens.expiresAt)
  }
  
  /**
   * Get stored project ID
   */
  getProjectId(): string | undefined {
    return this.tokens?.projectId
  }
  
  /**
   * Set and persist project ID
   */
  setProjectId(projectId: string): void {
    if (!this.tokens || this.tokens.projectId === projectId) return

    const updated = updateStoredTokens(this.accountEmail, current =>
      current.projectId === projectId ? undefined : { projectId }
    )
    if (updated) this.tokens = updated
  }
  
  /**
   * Check if token is expired or about to expire
   */
  isTokenExpired(): boolean {
    return getTokenStatus(this.tokens) !== 'valid'
  }
  
  /**
   * Get a valid access token, refreshing if necessary
   */
  async getValidAccessToken(): Promise<string> {
    if (!this.tokens) {
      throw new NotLoggedInError()
    }
    
    debug('token-manager', 'Checking token validity')
    
    // Check if token needs refresh
    if (this.isTokenExpired()) {
      debug('token-manager', 'Token expired or expiring soon, refreshing...')
      await this.refreshToken()
    }
    
    return this.tokens.accessToken
  }
  
  refreshToken(): Promise<void> {
    this.refreshing ??= this.performRefresh().finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }

  private async performRefresh(): Promise<void> {
    if (!this.tokens?.refreshToken) {
      throw new NotLoggedInError('No refresh token available. Please login again.')
    }

    const original = this.tokens
    const MAX_RETRIES = 3
    let response
    for (let attempt = 1; ; attempt++) {
      try {
        response = await refreshAccessToken(original.refreshToken)
        break
      } catch (err) {
        const retryable = err instanceof NetworkError || (err instanceof TokenRefreshError && err.isRetryable)
        if (!retryable || attempt === MAX_RETRIES) throw err

        const delayMs = 1000 * 2 ** (attempt - 1)
        debug('token-manager', `Token refresh attempt ${attempt} failed. Retrying in ${delayMs}ms...`, err)
        await this.sleep(delayMs)
      }
    }

    const refreshed = {
      accessToken: response.access_token,
      refreshToken: response.refresh_token || original.refreshToken,
      expiresAt: Date.now() + response.expires_in * 1000
    }
    const updated = updateStoredTokens(this.accountEmail, current => {
      // Another process may already have rotated the credentials we used.
      if (current.accessToken !== original.accessToken || current.refreshToken !== original.refreshToken ||
          current.expiresAt > original.expiresAt) return
      return refreshed
    })
    this.tokens = updated ?? { ...original, ...refreshed }
    if (updated && this.accountEmail) {
      try {
        updateLastUsed(this.accountEmail)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
    debug('token-manager', 'Token refreshed successfully')
  }
  
  /**
   * Sleep helper for retry delays
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}

// Singleton instance for default (active account) manager
let tokenManagerInstance: TokenManager | null = null

/**
 * Get the token manager instance for active account
 */
export function getTokenManager(): TokenManager {
  if (!tokenManagerInstance) {
    tokenManagerInstance = new TokenManager()
  }
  return tokenManagerInstance
}

/**
 * Get token manager for a specific account
 */
export function getTokenManagerForAccount(email: string): TokenManager {
  return new TokenManager(email)
}

/**
 * Reset the token manager (for testing or after account changes)
 */
export function resetTokenManager(): void {
  tokenManagerInstance = null
}
