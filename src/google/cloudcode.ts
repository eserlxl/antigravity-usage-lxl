/**
 * Google Cloud Code API client
 */

import { debug } from '../core/logger.js'
import { APIError, AuthenticationError, NetworkError, RateLimitError } from '../core/errors.js'
import type { TokenManager } from './token-manager.js'

export const BASE_URL = 'https://cloudcode-pa.googleapis.com'
export const USER_AGENT = 'antigravity'
export const REQUEST_TIMEOUT_MS = 15_000

export function googleNetworkError(err: unknown): NetworkError {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return new NetworkError(`Google request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`)
  }
  if (err instanceof TypeError && err.message.includes('fetch')) return new NetworkError()
  return new NetworkError(err instanceof Error ? err.message : undefined)
}

// Standard metadata for Cloud Code API calls
export const METADATA = {
  ideType: 'ANTIGRAVITY',
  platform: 'PLATFORM_UNSPECIFIED',
  pluginType: 'GEMINI'
}

/**
 * Raw API response types (based on extension code patterns)
 */
export interface LoadCodeAssistResponse {
  codeAssistEnabled?: boolean
  planInfo?: {
    monthlyPromptCredits?: number
    planType?: string
  }
  availablePromptCredits?: number
  cloudaicompanionProject?: string | { id?: string }
  currentTier?: {
    id?: string
    name?: string
    description?: string
  }
  paidTier?: {
    id?: string
  }
  allowedTiers?: Array<{ id?: string; isDefault?: boolean }>
}

/**
 * Model info in the response - keyed by model ID
 */
export interface ModelInfo {
  displayName?: string
  model?: string
  label?: string
  quotaInfo?: {
    remainingFraction?: number
    resetTime?: string
    isExhausted?: boolean
  }
  maxTokens?: number
  recommended?: boolean
  supportsImages?: boolean
  supportsThinking?: boolean
  modelProvider?: string
}

/**
 * The actual response structure - models is an object, not an array
 */
export interface FetchAvailableModelsResponse {
  models?: Record<string, ModelInfo>
  defaultAgentModelId?: string
}

export interface QuotaBucket {
  bucketId: string
  displayName: string
  window: string
  resetTime?: string
  description?: string
  remainingFraction?: number
}

export interface QuotaGroup {
  displayName: string
  description?: string
  buckets?: QuotaBucket[]
}

export interface RetrieveUserQuotaSummaryResponse {
  groups?: QuotaGroup[]
  description?: string
}

/**
 * Cloud Code API client
 */
export class CloudCodeClient {
  private projectId?: string
  
  constructor(private tokenManager: TokenManager) {
    // Initialize project ID from cached tokens (stored during login/quota fetch)
    this.projectId = tokenManager.getProjectId()
  }
  
  /**
   * Make an authenticated API request
   */
  private async request<T>(endpoint: string, body?: unknown): Promise<T> {
    const token = await this.tokenManager.getValidAccessToken()
    const url = `${BASE_URL}${endpoint}`
    
    debug('cloudcode', `Calling ${endpoint}`)
    
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT
        },
        body: body ? JSON.stringify(body) : undefined
      })
      
      debug('cloudcode', `Response status: ${response.status}`)
      
      if (response.status === 401 || response.status === 403) {
        const errorBody = await response.text()
        debug('cloudcode', `Auth error body: ${errorBody}`)
        if (response.status === 403) {
          throw new APIError('Google denied permission for this account.', 403)
        }
        throw new AuthenticationError('Authentication failed. Please run: antigravity-usage login')
      }
      
      if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after')?.trim()
        let retryMs = 0
        if (retryAfter && /^\d+$/.test(retryAfter)) {
          retryMs = Number(retryAfter) * 1000
        } else if (retryAfter?.includes(':')) {
          retryMs = Date.parse(retryAfter) - Date.now()
        }
        const hint = retryMs > 0 ? `. Retry after ${Math.ceil(retryMs / 1000)} seconds.` : ''
        throw new RateLimitError(`Rate limited by Google API${hint}`)
      }
      
      if (response.status >= 500) {
        throw new APIError(`Server error: ${response.status}`, response.status)
      }
      
      if (!response.ok) {
        const errorText = await response.text()
        debug('cloudcode', 'API error response', errorText)
        throw new APIError(`API request failed: ${response.status}`, response.status)
      }
      
      const data = await response.json() as T
      debug('cloudcode', 'API call successful')
      return data
    } catch (err) {
      if (err instanceof AuthenticationError || 
          err instanceof RateLimitError || 
          err instanceof APIError ||
          err instanceof SyntaxError) {
        throw err
      }

      throw googleNetworkError(err)
    }
  }
  
  /**
   * Load code assist status and plan info
   * Also extracts project ID for subsequent calls
   */
  async loadCodeAssist(): Promise<LoadCodeAssistResponse> {
    // Use complete metadata as per working implementation
    const response = await this.request<LoadCodeAssistResponse>('/v1internal:loadCodeAssist', {
      metadata: METADATA
    })
    
    // Store project ID for fetchAvailableModels
    // Handle both string and object formats
    if (response.cloudaicompanionProject) {
      if (typeof response.cloudaicompanionProject === 'string') {
        this.projectId = response.cloudaicompanionProject
      } else if (response.cloudaicompanionProject.id) {
        this.projectId = response.cloudaicompanionProject.id
      }
      debug('cloudcode', `Project ID: ${this.projectId}`)
    }
    
    return response
  }
  
  /**
   * Fetch available models with quota info
   * Requires project ID from loadCodeAssist
   */
  async fetchAvailableModels(): Promise<FetchAvailableModelsResponse> {
    const body = this.projectId ? { project: this.projectId } : {}
    return this.request<FetchAvailableModelsResponse>('/v1internal:fetchAvailableModels', body)
  }

  async retrieveUserQuotaSummary(): Promise<RetrieveUserQuotaSummaryResponse> {
    return this.request<RetrieveUserQuotaSummaryResponse>('/v1internal:retrieveUserQuotaSummary', {
      project: this.projectId || 'aicode-consumers'
    })
  }
}
