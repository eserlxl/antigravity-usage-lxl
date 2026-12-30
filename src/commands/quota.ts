/**
 * Quota command - fetch and display quota information
 */

import { fetchQuota, type QuotaMethod } from '../quota/service.js'
import type { QuotaSnapshot } from '../quota/types.js'
import { hasQuotaFigures } from '../quota/values.js'
import { printQuotaTable, printQuotaJson } from '../quota/format.js'
import { getTokenManager, getTokenManagerForAccount } from '../google/token-manager.js'
import { accountExists, getAccountManager, saveCache, loadCache, updateLastUsed } from '../accounts/index.js'
import { renderAllQuotaTable, type AllAccountsQuotaResult } from '../render/index.js'
import { error as logError, debug, warn } from '../core/logger.js'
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

function cacheQuota(email: string | null | undefined, snapshot: QuotaSnapshot): void {
  // The IDE may use another account than the active one, and agy does not name its account.
  if (snapshot.method !== 'google') email = snapshot.email
  if (!email) return
  try {
    if (snapshot.method !== 'google' && !accountExists(email)) return
    updateLastUsed(email)
    // A fault at Google can leave only the credits; they must not replace saved figures.
    const saved = hasQuotaFigures(snapshot) ? undefined : loadCache(email)?.snapshot
    if (saved && hasQuotaFigures(saved)) return
    saveCache(email, snapshot)
  } catch (err) {
    warn(`Could not update quota cache for ${email}: ${err instanceof Error ? err.message : 'Unknown error'}`)
  }
}

/**
 * Fetch quota for a single account
 */
async function fetchSingleAccountQuota(options: QuotaOptions): Promise<void> {
  // Only Google can select an account. The IDE and agy use their own logins.
  const method = options.account ? 'google' : options.method || 'auto'
  const accountEmail = options.account ?? getAccountManager().getActiveEmail()
  const getManager = () => accountEmail ? getTokenManagerForAccount(accountEmail) : getTokenManager()

  if (method === 'google' && !getManager().isLoggedIn()) {
    logError('Not logged in. Run: antigravity-usage login')
    process.exit(1)
  }

  try {
    debug('quota', `Fetching quota via ${method} method...`)
    const snapshot = await fetchQuota(method, getManager)
    cacheQuota(accountEmail, snapshot)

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
    console.error('🔄 Refreshing quota data for all accounts...\n')
  }

  async function fetchQuotaForAccount(email: string): Promise<AllAccountsQuotaResult> {
    const isActive = email === activeEmail
    let cache = options.refresh ? null : loadCache(email)

    let fetchError: string | undefined
    if (!cache?.valid) {
      try {
        debug('quota', `Fetching fresh data for ${email}`)
        const snapshot = await fetchQuota('google', () => getTokenManagerForAccount(email))
        cacheQuota(email, snapshot)
        return { email, isActive, status: 'success', snapshot }
      } catch (err) {
        debug('quota', `Error fetching quota for ${email}:`, err)
        fetchError = err instanceof Error ? err.message : 'Unknown error'
        // Another command may have saved newer figures during the request.
        cache = options.refresh ? null : loadCache(email)
        if (!cache) {
          return { email, isActive, status: 'error', error: fetchError }
        }
      }
    }

    debug('quota', `Using cached data for ${email}`)
    return { email, isActive, status: 'cached', snapshot: cache.snapshot, cacheAge: cache.age, error: fetchError }
  }

  const results: AllAccountsQuotaResult[] = []
  const batchSize = 4
  for (let i = 0; i < emails.length; i += batchSize) {
    const batch = emails.slice(i, i + batchSize)
    results.push(...await Promise.all(batch.map(fetchQuotaForAccount)))
  }

  if (results.every(result => result.status === 'error')) {
    process.exitCode = 1
  }

  if (options.json) {
    console.log(JSON.stringify(results, null, 2))
  } else {
    renderAllQuotaTable(results, { allModels: options.allModels })
  }
}

/** Errors whose message is shown as it is, with a tip where there is one */
const KNOWN_ERRORS: [abstract new (...args: never[]) => Error, tip?: string][] = [
  [NoAuthMethodAvailableError],
  [AntigravityNotRunningError, 'Make sure Antigravity is running in your IDE (VSCode, etc.)'],
  [LocalConnectionError, 'Try restarting your IDE or the Antigravity extension.'],
  [PortDetectionError, 'This may happen if the Antigravity language server is still starting up.'],
  [NotLoggedInError],
  [AuthenticationError],
  [NetworkError],
  [RateLimitError],
  [APIError]
]

/**
 * Handle quota errors
 */
function handleQuotaError(err: unknown): never {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const known = KNOWN_ERRORS.find(([type]) => err instanceof type)
  if (known) {
    logError(message)
    if (known[1]) console.error(`\nTip: ${known[1]}`)
  } else {
    logError(`Failed to fetch quota: ${message}`)
    debug('quota', 'Error details', err)
  }
  if (err instanceof RateLimitError && err.retryAfterMs) {
    console.error(`Retry after ${Math.ceil(err.retryAfterMs / 1000)} seconds.`)
  }
  process.exit(1)
}

export async function quotaCommand(options: QuotaOptions): Promise<void> {
  if (options.all && options.account !== undefined) {
    logError('Cannot combine --account with --all.')
    process.exitCode = 1
    return
  }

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
