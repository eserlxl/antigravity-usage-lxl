/**
 * Quota command - fetch and display quota information
 */

import { fetchQuota, type QuotaMethod } from '../quota/service.js'
import { printQuotaTable, printQuotaJson } from '../quota/format.js'
import { getTokenManager, getTokenManagerForAccount, type TokenManager } from '../google/token-manager.js'
import { getAccountManager, saveCache, isCacheValid, loadCache, getCacheAge, updateLastUsed } from '../accounts/index.js'
import { renderAllQuotaTable, type AllAccountsQuotaResult } from '../render/index.js'
import { error as logError, debug, info } from '../core/logger.js'
import {
  NotLoggedInError,
  AuthenticationError,
  NetworkError,
  RateLimitError,
  APIError,
  AntigravityNotRunningError,
  LocalConnectionError,
  PortDetectionError,
  NoAuthMethodAvailableError
} from '../core/errors.js'

interface QuotaOptions {
  json?: boolean
  method?: QuotaMethod
  all?: boolean
  account?: string
  refresh?: boolean
  allModels?: boolean
}

/**
 * Fetch quota for a single account
 */
async function fetchSingleAccountQuota(options: QuotaOptions): Promise<void> {
  // Only Google can select an account. The IDE and agy use their own logins.
  const method = options.account ? 'google' : options.method || 'auto'
  const accountEmail = options.account ?? getAccountManager().getActiveEmail()
  let tokenManager: TokenManager | undefined

  if (method === 'google' || method === 'auto') {
    tokenManager = accountEmail ? getTokenManagerForAccount(accountEmail) : getTokenManager()
    if (method === 'google' && !tokenManager.isLoggedIn()) {
      logError('Not logged in. Run: antigravity-usage login')
      process.exit(1)
    }
  }

  try {
    debug('quota', `Fetching quota via ${method} method...`)
    const snapshot = await fetchQuota(method, tokenManager)

    if (accountEmail && snapshot.method === 'google') {
      updateLastUsed(accountEmail)
      saveCache(accountEmail, snapshot)
    }

    if (options.json) {
      printQuotaJson(snapshot)
    } else {
      printQuotaTable(snapshot, { allModels: options.allModels })
    }
  } catch (err) {
    handleQuotaError(err)
  }
}

/**
 * Fetch quota for all accounts
 */
async function fetchAllAccountsQuota(options: QuotaOptions): Promise<void> {
  const manager = getAccountManager()
  const emails = manager.getAccountEmails()
  const activeEmail = manager.getActiveEmail()

  if (emails.length === 0) {
    logError('No accounts found. Run: antigravity-usage login')
    process.exit(1)
  }

  if (options.refresh) {
    info('🔄 Refreshing quota data for all accounts...\n')
  }

  async function fetchQuotaForAccount(email: string): Promise<AllAccountsQuotaResult> {
    const isActive = email === activeEmail
    const cached = loadCache(email)
    const matches = cached?.method === 'google' && (cached.email === undefined || cached.email === email)

    if (options.refresh || !matches || !isCacheValid(email)) {
      try {
        debug('quota', `Fetching fresh data for ${email}`)
        const snapshot = await fetchQuota('google', getTokenManagerForAccount(email))
        if (snapshot.method === 'google') {
          updateLastUsed(email)
          saveCache(email, snapshot)
        }
        return { email, isActive, status: 'success', snapshot }
      } catch (err) {
        debug('quota', `Error fetching quota for ${email}:`, err)
        if (!matches) {
          return {
            email,
            isActive,
            status: 'error',
            error: err instanceof Error ? err.message : 'Unknown error'
          }
        }
      }
    }

    debug('quota', `Using cached data for ${email}`)
    return { email, isActive, status: 'cached', snapshot: cached, cacheAge: getCacheAge(email) || 0 }
  }

  const results: AllAccountsQuotaResult[] = []
  const batchSize = 4
  for (let i = 0; i < emails.length; i += batchSize) {
    const batch = emails.slice(i, i + batchSize)
    results.push(...await Promise.all(batch.map(fetchQuotaForAccount)))
  }

  if (options.json) {
    console.log(JSON.stringify(results, null, 2))
  } else {
    renderAllQuotaTable(results, { allModels: options.allModels })
  }
}

/**
 * Handle quota errors
 */
function handleQuotaError(err: unknown): never {
  if (err instanceof NoAuthMethodAvailableError) {
    logError(err.message)
    process.exit(1)
  }

  // Local method specific errors
  if (err instanceof AntigravityNotRunningError) {
    logError(err.message)
    console.log('\nTip: Make sure Antigravity is running in your IDE (VSCode, etc.)')
    process.exit(1)
  }

  if (err instanceof LocalConnectionError) {
    logError(err.message)
    console.log('\nTip: Try restarting your IDE or the Antigravity extension.')
    process.exit(1)
  }

  if (err instanceof PortDetectionError) {
    logError(err.message)
    console.log('\nTip: This may happen if the Antigravity language server is still starting up.')
    process.exit(1)
  }

  // Google method specific errors
  if (err instanceof NotLoggedInError) {
    logError(err.message)
    process.exit(1)
  }

  if (err instanceof AuthenticationError) {
    logError(err.message)
    process.exit(1)
  }

  if (err instanceof NetworkError) {
    logError(err.message)
    process.exit(1)
  }

  if (err instanceof RateLimitError) {
    logError(err.message)
    if (err.retryAfterMs) {
      const seconds = Math.ceil(err.retryAfterMs / 1000)
      console.log(`Retry after ${seconds} seconds.`)
    }
    process.exit(1)
  }

  if (err instanceof APIError) {
    logError(err.message)
    process.exit(1)
  }

  // Unknown error
  logError(`Failed to fetch quota: ${err instanceof Error ? err.message : 'Unknown error'}`)
  debug('quota', 'Error details', err)
  process.exit(1)
}

export async function quotaCommand(options: QuotaOptions): Promise<void> {
  if (options.account !== undefined && (!options.account || !getAccountManager().hasAccount(options.account))) {
    logError(`Account '${options.account}' not found.`)
    process.exit(1)
  }

  if (options.all) {
    await fetchAllAccountsQuota(options)
  } else {
    await fetchSingleAccountQuota(options)
  }
}
