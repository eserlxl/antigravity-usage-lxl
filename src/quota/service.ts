/**
 * Quota service - orchestrates fetching quota data
 */

import { debug, warn } from '../core/logger.js'
import { getTokenManager, type TokenManager } from '../google/token-manager.js'
import {
  CloudCodeClient,
  type FetchAvailableModelsResponse,
  type RetrieveUserQuotaSummaryResponse
} from '../google/cloudcode.js'
import { parseQuotaGroups, parseQuotaSnapshot } from '../google/parser.js'
import { extractProjectId } from '../google/oauth.js'
import { 
  detectAntigravityProcess, 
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

export async function fetchQuota(method: QuotaMethod = 'auto', tokenManager?: TokenManager): Promise<QuotaSnapshot> {
  if (method === 'local') return fetchQuotaLocal()
  if (method === 'google') return fetchQuotaGoogle(tokenManager)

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
    return await fetchQuotaAgy()
  } catch (err) {
    agyError = err
    debug('service', 'agy method failed', err)
    if (method === 'agy') {
      throw new Error('`agy usage --json` failed. Check that agy is installed and you are signed in.')
    }
  }

  const manager = tokenManager ?? getTokenManager()
  if (!manager.isLoggedIn()) throw new NoAuthMethodAvailableError()
  debug('service', 'User is logged in, falling back to Google method')
  warn(`Using Google, which may leave out some models and limits.
   IDE: ${firstLine(localError)}
   agy: ${firstLine(agyError)}`)
  return fetchQuotaGoogle(manager)
}

/** A failed command says why on stderr; its message only repeats the command. */
function firstLine(err: unknown): string {
  const { stderr, message } = err as Error & { stderr?: string }
  return (stderr || message).trim().split('\n')[0]
}

/**
 * Fetch quota from Google Cloud Code API
 */
async function fetchQuotaGoogle(tokenManager = getTokenManager()): Promise<QuotaSnapshot> {
  debug('service', 'Fetching quota from Google')
  
  const email = tokenManager.getEmail()
  const client = new CloudCodeClient(tokenManager)
  
  // Fetch code assist (this one usually works)
  const codeAssistResponse = await client.loadCodeAssist()
  debug('service', 'Code assist response received', JSON.stringify(codeAssistResponse))
  
  // Save project ID to token storage for future use
  if (codeAssistResponse?.cloudaicompanionProject) {
    const projectId = extractProjectId(codeAssistResponse.cloudaicompanionProject)
    if (projectId) {
      tokenManager.setProjectId(projectId)
      debug('service', `Project ID saved: ${projectId}`)
    }
  }
  
  // Try to fetch models, but it might fail with 403
  let modelsResponse: FetchAvailableModelsResponse = {}
  try {
    modelsResponse = await client.fetchAvailableModels()
    debug('service', 'Models response received', JSON.stringify(modelsResponse))
  } catch (err) {
    debug('service', 'Failed to fetch models (might need different permissions)', err)
    // Continue without models - we'll still show prompt credits
  }
  
  let quotaSummary: RetrieveUserQuotaSummaryResponse | undefined
  try {
    quotaSummary = await client.retrieveUserQuotaSummary()
  } catch (err) {
    debug('service', 'Quota group summary unavailable', err)
  }
  const snapshot = parseQuotaSnapshot(codeAssistResponse, modelsResponse, email, quotaSummary)
  
  debug('service', 'Quota snapshot created')
  return snapshot
}

/**
 * Fetch quota from local Antigravity language server
 */
async function fetchQuotaLocal(): Promise<QuotaSnapshot> {
  debug('service', 'Fetching quota from local Antigravity server')
  
  // Step 1: Detect Antigravity process
  const processInfo = await detectAntigravityProcess()
  if (!processInfo) {
    throw new AntigravityNotRunningError()
  }
  
  debug('service', `Found Antigravity process: PID ${processInfo.pid}`)
  
  // Step 2: Discover all listening ports (to find the connect port, not extension_server_port)
  let ports = await discoverPorts(processInfo.pid)

  if (ports.length === 0 && processInfo.extensionServerPort) {
    debug('service', `Falling back to extension_server_port: ${processInfo.extensionServerPort}`)
    ports = [processInfo.extensionServerPort]
  }

  if (ports.length === 0) {
    throw new PortDetectionError()
  }
  
  debug('service', `Discovered ${ports.length} listening ports: ${ports.join(', ')}`)
  
  // Step 3: Probe ports to find Connect API (pass CSRF token for authentication)
  const probeResult = await probeForConnectAPI(ports, processInfo.csrfToken)
  if (!probeResult) {
    throw new LocalConnectionError('Could not find Antigravity Connect API on any port')
  }
  
  debug('service', `Found Connect API at ${probeResult.baseUrl}`)
  
  // Step 4: Connect to API and get user status
  const client = new ConnectClient(probeResult.baseUrl, processInfo.csrfToken)
  const userStatus = await client.getUserStatus()
  
  debug('service', 'User status received from local server')
  
  // Step 5: Parse into QuotaSnapshot
  const snapshot = parseLocalQuotaSnapshot(userStatus)

  try {
    snapshot.quotaGroups = parseQuotaGroups(await client.retrieveUserQuotaSummary())
  } catch (err) {
    debug('service', 'Quota group summary unavailable', err)
  }

  debug('service', 'Local quota snapshot created')
  return snapshot
}
