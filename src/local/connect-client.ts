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
  async getUserStatus(): Promise<unknown> {
    debug('connect-client', 'Fetching user status via Connect RPC')
    
    // Use the correct Connect RPC endpoint
    const endpoint = '/exa.language_server_pb.LanguageServerService/GetUserStatus'
    
    try {
      const response = await this.request('POST', endpoint, USER_STATUS_REQUEST)
      
      debug('connect-client', `Got response from ${endpoint}`)
      return response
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
}
