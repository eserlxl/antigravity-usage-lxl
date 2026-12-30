/**
 * Quota service - orchestrates fetching quota data
 */

import { debug, warn } from '../core/logger.js'
import { getTokenManager, type TokenManager } from '../google/token-manager.js'
import { CloudCodeClient } from '../google/cloudcode.js'
import { parseQuotaGroups, parseQuotaSnapshot } from '../google/parser.js'
import { extractProjectId } from '../google/oauth.js'
import { 
  detectAntigravityProcesses,
  discoverPorts, 
  probeForConnectAPI, 
  ConnectClient, 
  parseLocalQuotaSnapshot 
} from '../local/index.js'
import { 
  AntigravityNotRunningError, 
  LocalConnectionError, 
  PortDetectionError,
  NoAuthMethodAvailableError
} from '../core/errors.js'
import { fetchQuotaAgy } from './agy.js'
import type { QuotaSnapshot } from './types.js'

export type QuotaMethod = QuotaSnapshot['method'] | 'auto'

function requireQuota(snapshot: QuotaSnapshot, failure?: unknown): QuotaSnapshot {
  const { quotaGroups, models, promptCredits } = snapshot
  if (promptCredits) {
    const { available, monthly, usedPercentage, remainingPercentage } = promptCredits
    if (![available, monthly, usedPercentage, remainingPercentage].every(Number.isFinite)) {
      delete snapshot.promptCredits
    } else if (snapshot.method === 'google') {
      return snapshot
    }
  }
  if (
    quotaGroups?.some(group => group.buckets.length > 0) ||
    models.some(model => Number.isFinite(model.remainingPercentage) || model.isExhausted === true)
  ) {
    return snapshot
  }
  throw failure ?? new Error(`No quota data returned by ${snapshot.method}`)
}

/** Account files are read only when Google is asked, so a damaged one cannot stop the IDE or agy. */
export async function fetchQuota(method: QuotaMethod = 'auto', getManager: () => TokenManager = getTokenManager): Promise<QuotaSnapshot> {
  if (method === 'local') return fetchQuotaLocal()
  if (method === 'google') return fetchQuotaGoogle(getManager())

  let localError: unknown
  let agyError: unknown

  if (method === 'auto') {
    try {
      debug('service', 'Auto mode: trying local method first')
      return await fetchQuotaLocal()
    } catch (err) {
      localError = err
      debug('service', 'Auto mode: local method failed', err)
    }
  }

  try {
    return requireQuota(await fetchQuotaAgy())
  } catch (err) {
    agyError = err
    debug('service', 'agy method failed', err)
    if (method === 'agy') {
      throw new Error(`\`agy usage --json\` failed: ${firstLine(err)}\nCheck that agy is installed and you are signed in.`, { cause: err })
    }
  }

  const manager = getManager()
  const reasons = `   IDE: ${firstLine(localError)}
   agy: ${firstLine(agyError)}`
  if (!manager.isLoggedIn()) throw new NoAuthMethodAvailableError(reasons)
  debug('service', 'User is logged in, falling back to Google method')
  warn(`Using Google, which may leave out some models and limits.
${reasons}`)
  return fetchQuotaGoogle(manager)
}

/** A failed command says why on stderr; its message only repeats the command. */
function firstLine(err: unknown): string {
  const { stderr, message } = err as Error & { stderr?: string }
  return (stderr?.trim() || message.trim()).split('\n')[0]
}

/**
 * Fetch quota from Google Cloud Code API
 */
async function fetchQuotaGoogle(tokenManager: TokenManager): Promise<QuotaSnapshot> {
  debug('service', 'Fetching quota from Google')
  
  const email = tokenManager.getEmail()
  const client = new CloudCodeClient(tokenManager)
  
  // Fetch code assist (this one usually works)
  const codeAssistResponse = await client.loadCodeAssist()
  debug('service', 'Code assist response received', codeAssistResponse)
  
  // Save project ID to token storage for future use
  if (codeAssistResponse?.cloudaicompanionProject) {
    const projectId = extractProjectId(codeAssistResponse.cloudaicompanionProject)
    if (projectId) {
      try {
        tokenManager.setProjectId(projectId)
        debug('service', `Project ID saved: ${projectId}`)
      } catch (err) {
        // The message of a file error holds the path, and with it the account address.
        warn(`Could not save project ID: ${(err as NodeJS.ErrnoException).code ?? 'unknown error'}`)
      }
    }
  }
  
  // A limit can reset while the slower of the two answers is on its way.
  const timestamp = new Date().toISOString()
  const results = await Promise.allSettled([
    client.fetchAvailableModels(),
    client.retrieveUserQuotaSummary()
  ])
  const [models, summary] = results
  if (models.status === 'fulfilled') {
    debug('service', 'Models response received', models.value)
  } else {
    debug('service', 'Failed to fetch models (might need different permissions)', models.reason)
  }
  if (summary.status === 'rejected') {
    debug('service', 'Quota group summary unavailable', summary.reason)
  }
  const snapshot = parseQuotaSnapshot(
    codeAssistResponse,
    models.status === 'fulfilled' ? models.value : {},
    email,
    summary.status === 'fulfilled' ? summary.value : undefined
  )
  return requireQuota({ ...snapshot, timestamp }, results.find(result => result.status === 'rejected')?.reason)
}

/**
 * Fetch quota from local Antigravity language server
 */
async function fetchQuotaLocal(): Promise<QuotaSnapshot> {
  debug('service', 'Fetching quota from local Antigravity server')

  const candidates = await detectAntigravityProcesses()
  if (candidates.length === 0) {
    throw new AntigravityNotRunningError()
  }

  let foundPorts = false
  let statusError: unknown
  for (const { pid, csrfToken, advertisedPorts } of candidates) {
    const ports = new Set([...await discoverPorts(pid), ...advertisedPorts])
    while (ports.size > 0) {
      foundPorts = true
      const endpoint = await probeForConnectAPI([...ports], csrfToken)
      if (!endpoint) break

      try {
        const client = new ConnectClient(endpoint.baseUrl, csrfToken)
        const snapshot = parseLocalQuotaSnapshot(await client.getUserStatus())
        try {
          snapshot.quotaGroups = parseQuotaGroups(await client.retrieveUserQuotaSummary())
        } catch (err) {
          debug('service', 'Quota group summary unavailable', err)
        }
        return requireQuota(snapshot)
      } catch (err) {
        debug('service', `Unusable status from ${endpoint.baseUrl}`, err)
        statusError ??= err
        ports.delete(endpoint.port)
      }
    }
  }

  if (statusError) throw statusError
  if (!foundPorts) throw new PortDetectionError()
  throw new LocalConnectionError('Could not find Antigravity Connect API on any port')
}
