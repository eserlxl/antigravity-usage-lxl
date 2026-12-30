export const USER_STATUS_REQUEST = {
  metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' }
}

/**
 * Connect client - client for Antigravity Connect API
 */

import https from 'https'
import http from 'http'
import { debug } from '../core/logger.js'
import type { RetrieveUserQuotaSummaryResponse } from '../google/cloudcode.js'
import { hasValidModelLabel, modelFraction, timeUntilResetMs } from '../quota/values.js'

export interface ConnectUserStatus {
  // Basic status fields
  isAuthenticated?: boolean
  email?: string
  
  // Quota information (structure may vary based on actual API)
  quota?: {
    promptCredits?: {
      used?: number
      limit?: number
      remaining?: number
    }
    models?: Array<{
      modelId: string
      displayName?: string
      label?: string
      quota?: {
        remaining?: number
        limit?: number
        usedPercentage?: number
        remainingPercentage?: number
        resetTime?: string
        timeUntilResetMs?: number
      }
      isExhausted?: boolean
    }>
  }
  
  // Raw response for debugging
  raw?: unknown
}

export interface ConnectModelInfo {
  modelId: string
  displayName?: string
  label?: string
  quota?: {
    remaining?: number
    limit?: number
    usedPercentage?: number
    remainingPercentage?: number
    resetTime?: string
    timeUntilResetMs?: number
  }
  isExhausted?: boolean
}

export class ConnectClient {
  private baseUrl: string
  private csrfToken: string | undefined
  private isHttps: boolean
  
  constructor(baseUrl: string, csrfToken?: string) {
    this.baseUrl = baseUrl
    this.csrfToken = csrfToken
    this.isHttps = baseUrl.startsWith('https://')
    
    debug('connect-client', `Initialized with baseUrl: ${baseUrl}, hasToken: ${!!csrfToken}`)
  }
  
  /**
   * Get user status including quota information
   * Uses Connect RPC protocol to communicate with Antigravity language server
   */
  async getUserStatus(): Promise<ConnectUserStatus> {
    debug('connect-client', 'Fetching user status via Connect RPC')
    
    // Use the correct Connect RPC endpoint
    const endpoint = '/exa.language_server_pb.LanguageServerService/GetUserStatus'
    
    try {
      const response = await this.request('POST', endpoint, USER_STATUS_REQUEST)
      
      debug('connect-client', `Got response from ${endpoint}`)
      return this.parseUserStatus(response)
    } catch (err) {
      debug('connect-client', 'Connect RPC call failed', err)
      throw new Error(`Failed to fetch user status: ${err instanceof Error ? err.message : 'Unknown error'}`, { cause: err })
    }
  }

  async retrieveUserQuotaSummary(): Promise<RetrieveUserQuotaSummaryResponse> {
    const endpoint = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary'
    // Without this the server can answer from a cache that outlives a quota reset.
    const result = await this.request('POST', endpoint, { forceRefresh: true }) as { response: RetrieveUserQuotaSummaryResponse }
    return result.response
  }
  
  /**
   * Make an HTTP(S) request to the Connect API
   */
  private request(method: string, path: string, body?: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.baseUrl)
      
      const headers: Record<string, string> = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      }
      
      if (this.csrfToken) {
        // Use the correct CSRF header name for Antigravity Connect RPC
        headers['X-Codeium-Csrf-Token'] = this.csrfToken
      }
      
      const options = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method,
        headers,
        // An idle timeout would let a server that keeps sending hold the command forever.
        signal: AbortSignal.timeout(5000),
        rejectUnauthorized: false, // Allow self-signed certificates
      }
      
      const protocol = this.isHttps ? https : http
      
      const req = protocol.request(options, (res) => {
        let data = ''

        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', (chunk) => {
          data += chunk
        })
        
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const parsed = JSON.parse(data)
              resolve(parsed)
            } catch {
              resolve(data)
            }
          } else if (res.statusCode === 404) {
            // Endpoint not found, try next
            reject(new Error(`Endpoint not found: ${path}`))
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data}`))
          }
        })
      })
      
      req.on('error', (err) => {
        reject(err)
      })
      
      req.on('close', () => {
        reject(new Error('Connection closed without a response'))
      })
      
      if (body) {
        req.write(JSON.stringify(body))
      }
      
      req.end()
    })
  }
  
  /**
   * Parse raw API response into ConnectUserStatus
   */
  private parseUserStatus(response: unknown): ConnectUserStatus {
    debug('connect-client', 'Raw response:', response)

    const data = response as Record<string, unknown>
    const userStatus = (data?.userStatus === undefined ? data : data.userStatus) as Record<string, unknown>
    if (typeof userStatus !== 'object' || userStatus === null || Array.isArray(userStatus)) {
      throw new Error('Invalid user status response')
    }
    if (data.isAuthenticated === false || userStatus.isAuthenticated === false) {
      throw new Error('Local user is not authenticated')
    }

    const status: ConnectUserStatus = { raw: response }
    
    // Extract email from userStatus
    if ('email' in userStatus && typeof userStatus.email === 'string') {
      status.email = userStatus.email
    }
    
    // Extract authentication status
    if ('isAuthenticated' in userStatus) {
      status.isAuthenticated = Boolean(userStatus.isAuthenticated)
    }
    
    // Extract quota from the nested structure
    status.quota = this.extractQuota(userStatus)
    
    return status
  }
  
  /**
   * Extract quota information from response
   */
  private extractQuota(data: Record<string, unknown>): ConnectUserStatus['quota'] {
    const quota: ConnectUserStatus['quota'] = {}
    
    // Extract prompt credits from planStatus structure
    const planStatus = data.planStatus as Record<string, unknown> | undefined
    if (planStatus) {
      const available = planStatus.availablePromptCredits
      const planInfo = planStatus.planInfo as Record<string, unknown> | undefined
      const monthly = planInfo?.monthlyPromptCredits
      
      if (typeof available === 'number' && typeof monthly === 'number') {
        const used = monthly - available
        quota.promptCredits = {
          used,
          limit: monthly,
          remaining: available
        }
      }
    }
    
    // Extract models from cascadeModelConfigData
    const cascadeData = data.cascadeModelConfigData as Record<string, unknown> | undefined
    const clientModelConfigs = cascadeData?.clientModelConfigs
    
    if (Array.isArray(clientModelConfigs)) {
      quota.models = clientModelConfigs.map(this.parseModel.bind(this)).filter(model => model !== undefined)
    }
    
    return quota
  }
  
  /**
   * Parse a single model from the response
   */
  private parseModel(model: unknown): ConnectModelInfo | undefined {
    if (!hasValidModelLabel(model)) return undefined
    
    // Extract model ID from modelOrAlias structure
    const modelOrAlias = model.modelOrAlias as Record<string, unknown> | undefined
    const id = modelOrAlias?.model ?? model.modelId
    const modelId = typeof id === 'string' ? id : 'unknown'
    const label = model.label || model.displayName || modelId
    
    // Extract quota info
    const quotaInfo = model.quotaInfo as Record<string, unknown> | undefined
    const resetTime = typeof quotaInfo?.resetTime === 'string' ? quotaInfo.resetTime : undefined
    const remainingFraction = modelFraction(quotaInfo?.remainingFraction, resetTime)

    return {
      modelId,
      displayName: model.displayName || label,
      label,
      quota: {
        remaining: undefined,
        limit: undefined,
        usedPercentage: remainingFraction !== undefined ? (1 - remainingFraction) : undefined,
        remainingPercentage: remainingFraction,
        resetTime,
        timeUntilResetMs: timeUntilResetMs(resetTime),
      },
      isExhausted: remainingFraction === 0 || quotaInfo?.isExhausted === true || model.isExhausted === true
    }
  }
}
