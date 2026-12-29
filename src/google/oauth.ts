/**
 * OAuth configuration and flow
 */

import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { URL, URLSearchParams } from 'node:url'
import open from 'open'
import inquirer from 'inquirer'
import { TokenRefreshError } from '../core/errors.js'
import { debug, info } from '../core/logger.js'
import { getAccountManager } from '../accounts/index.js'
import type { OAuthTokenResponse, StoredTokens } from '../quota/types.js'
import {
  BASE_URL, USER_AGENT, METADATA, REQUEST_TIMEOUT_MS, googleNetworkError, type LoadCodeAssistResponse
} from './cloudcode.js'

// OAuth configuration
// Default credentials provided - users can override with environment variables if needed
const OAUTH_CONFIG = {
  clientId: process.env.ANTIGRAVITY_OAUTH_CLIENT_ID || '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com',
  clientSecret: process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET || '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',
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  scopes: [
    'https://www.googleapis.com/auth/cloud-platform',
    'https://www.googleapis.com/auth/userinfo.email'
  ]
}

// Cloud Code API configuration
const CLOUDCODE_CONFIG = {
  onboardAttempts: 5,
  onboardDelayMs: 2000
}

interface OAuthOptions {
  noBrowser?: boolean
  port?: number
  manual?: boolean
}

type OAuthResult =
  | { success: true; email: string }
  | { success: false; error: string }

interface OnboardUserResponse {
  done?: boolean
  response?: {
    cloudaicompanionProject?: string | { id?: string }
  }
}

interface ProjectIdResult {
  projectId?: string
  tierId?: string
}

/**
 * Generate a random state parameter for CSRF protection
 */
function generateState(): string {
  return randomBytes(32).toString('hex')
}

/**
 * Get available port for callback server
 */
async function getAvailablePort(preferredPort?: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(preferredPort || 0, '127.0.0.1', () => {
      const address = server.address()
      if (address && typeof address === 'object') {
        const port = address.port
        server.close(() => resolve(port))
      } else {
        reject(new Error('Failed to get server address'))
      }
    })
    server.on('error', reject)
  })
}

async function requestTokens(params: URLSearchParams): Promise<OAuthTokenResponse> {
  params.set('client_id', OAUTH_CONFIG.clientId)
  params.set('client_secret', OAUTH_CONFIG.clientSecret)
  let response: Response
  let body: string
  try {
    response = await fetch(OAUTH_CONFIG.tokenUrl, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    })
    body = await response.text()
  } catch (err) {
    throw googleNetworkError(err)
  }

  let data
  try {
    data = JSON.parse(body)
  } catch {
    // A proxy may return plain text even for a retryable server error.
  }

  const statusCode = response.status
  const refreshing = params.get('grant_type') === 'refresh_token'
  if (!response.ok) {
    const oauthError = typeof data?.error === 'string' ? data.error : undefined
    const description = typeof data?.error_description === 'string' ? data.error_description : undefined
    const reason = [oauthError, description].filter(Boolean).join(' - ') || body || response.statusText
    if (!refreshing) throw new Error(`Token exchange failed: ${statusCode} ${reason}`)

    const invalid = oauthError === 'invalid_grant' || oauthError === 'invalid_token'
    const isRetryable = !invalid && (statusCode === 429 || (statusCode >= 500 && statusCode < 600))
    throw new TokenRefreshError(
      invalid ? `Refresh token invalid or expired (${oauthError}). Run: antigravity-usage login`
        : `Token refresh failed: ${statusCode} ${reason}`,
      { statusCode, oauthError, isRetryable }
    )
  }

  if (typeof data?.access_token !== 'string' || !data.access_token.trim() ||
      typeof data.expires_in !== 'number' || data.expires_in <= 0 || !Number.isFinite(data.expires_in * 1000) ||
      (data.refresh_token !== undefined && typeof data.refresh_token !== 'string')) {
    if (!refreshing) throw new Error('Invalid token exchange response')
    throw new TokenRefreshError('Invalid token refresh response', { statusCode })
  }
  return data
}

/**
 * Get user email from access token
 */
async function getUserEmail(accessToken: string): Promise<OAuthResult> {
  debug('oauth', 'Fetching user info')
  
  try {
    const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    })
    
    if (!response.ok) {
      const reason = response.statusText || await response.text()
      return { success: false, error: `User info request failed: ${response.status} ${reason}`.trim() }
    }

    const data = await response.json() as { email?: string }
    if (typeof data?.email !== 'string' || !data.email.trim()) {
      return { success: false, error: 'Google user info did not include an email address.' }
    }
    return { success: true, email: data.email.trim() }
  } catch (err) {
    return { success: false, error: `User info request failed: ${googleNetworkError(err).message}` }
  }
}

/**
 * Extract project ID from cloudaicompanionProject field
 * Handles both string and object { id: string } formats
 */
export function extractProjectId(value: unknown): string | undefined {
  // Case 1: Non-empty string
  if (typeof value === 'string' && value.length > 0) {
    return value
  }
  
  // Case 2: Object with 'id' property that is a non-empty string
  if (value && typeof value === 'object' && 'id' in value) {
    const id = (value as { id?: unknown }).id
    if (typeof id === 'string' && id.length > 0) {
      return id
    }
  }
  
  // Case 3: Missing or invalid
  return undefined
}

/**
 * Pick the tier ID to use for onboarding
 * Priority: default tier from allowedTiers > first tier from allowedTiers > 'LEGACY' > tierIdFromLoad
 */
export function pickOnboardTier(
  allowedTiers: LoadCodeAssistResponse['allowedTiers'],
  tierIdFromLoad?: string
): string | undefined {
  if (!allowedTiers || allowedTiers.length === 0) {
    return tierIdFromLoad
  }
  
  // Find default tier
  const defaultTier = allowedTiers.find(t => t.isDefault === true && t.id && t.id.length > 0)
  if (defaultTier?.id) {
    return defaultTier.id
  }
  
  // Find first tier with valid ID
  const firstTier = allowedTiers.find(t => t.id && t.id.length > 0)
  if (firstTier?.id) {
    return firstTier.id
  }
  
  return 'LEGACY'
}

/**
 * Sleep helper for retry delays
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Try to onboard user with retry logic
 * Calls onboardUser endpoint until done=true or max attempts reached
 */
async function tryOnboardUser(accessToken: string, tierId: string): Promise<string | undefined> {
  debug('oauth', `Starting onboard flow with tierId: ${tierId}`)
  
  const payload = {
    tierId,
    metadata: METADATA
  }
  
  for (let attempt = 1; attempt <= CLOUDCODE_CONFIG.onboardAttempts; attempt++) {
    debug('oauth', `Onboard attempt ${attempt}/${CLOUDCODE_CONFIG.onboardAttempts}`)
    
    try {
      const response = await fetch(`${BASE_URL}/v1internal:onboardUser`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT
        },
        body: JSON.stringify(payload)
      })
      
      if (!response.ok) {
        debug('oauth', `Onboard request failed: ${response.status}`)
        // Don't retry on 403/401 - these are permanent failures
        if (response.status === 401 || response.status === 403) {
          debug('oauth', 'Onboarding forbidden or unauthorized, stopping retries')
          return undefined
        }
      } else {
        const data = await response.json() as OnboardUserResponse
        debug('oauth', `Onboard response: done=${data.done}`)
        
        if (data.done === true) {
          const projectId = extractProjectId(data.response?.cloudaicompanionProject)
          if (projectId) {
            debug('oauth', `Onboarding complete, projectId: ${projectId}`)
            return projectId
          }
          debug('oauth', 'Onboarding done but no projectId in response')
          return undefined
        }
      }
    } catch (err) {
      debug('oauth', `Onboard attempt ${attempt} error:`, googleNetworkError(err))
    }
    
    // Wait before next attempt (unless this is the last attempt)
    if (attempt < CLOUDCODE_CONFIG.onboardAttempts) {
      debug('oauth', `Waiting ${CLOUDCODE_CONFIG.onboardDelayMs}ms before next attempt`)
      await sleep(CLOUDCODE_CONFIG.onboardDelayMs)
    }
  }
  
  debug('oauth', 'Onboarding attempts exhausted')
  return undefined
}

/**
 * Resolve project ID from Cloud Code API
 * First tries loadCodeAssist, if no projectId then initiates onboarding
 */
export async function resolveProjectId(accessToken: string): Promise<ProjectIdResult> {
  debug('oauth', 'Resolving project ID from Cloud Code API')
  
  try {
    // Step 1: Call loadCodeAssist
    const response = await fetch(`${BASE_URL}/v1internal:loadCodeAssist`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT
      },
      body: JSON.stringify({ metadata: METADATA })
    })
    
    if (!response.ok) {
      debug('oauth', `loadCodeAssist failed: ${response.status}`)
      return { projectId: undefined, tierId: undefined }
    }
    
    const data = await response.json() as LoadCodeAssistResponse
    
    // Step 2: Extract project ID and tier
    const projectId = extractProjectId(data.cloudaicompanionProject)
    const tierId = data.paidTier?.id || data.currentTier?.id
    
    // Step 3: If we have projectId, return immediately
    if (projectId) {
      debug('oauth', `Got projectId from loadCodeAssist: ${projectId}`)
      return { projectId, tierId }
    }
    
    // Step 4: No projectId - need to onboard
    debug('oauth', 'No projectId in loadCodeAssist response, initiating onboarding')
    
    const onboardTier = pickOnboardTier(data.allowedTiers, tierId)
    
    if (!onboardTier) {
      debug('oauth', 'Cannot determine tier for onboarding')
      return { projectId: undefined, tierId }
    }
    
    // Step 5: Try onboarding
    const onboardedProjectId = await tryOnboardUser(accessToken, onboardTier)
    
    return {
      projectId: onboardedProjectId,
      tierId: onboardTier
    }
  } catch (err) {
    debug('oauth', 'Error resolving project ID', googleNetworkError(err))
    return { projectId: undefined, tierId: undefined }
  }
}

/**
 * Complete login process: exchange code for tokens, get user info, resolve project ID
 */
async function completeLogin(code: string, redirectUri: string): Promise<OAuthResult> {
  // Exchange code for tokens
  const tokenResponse = await requestTokens(new URLSearchParams({
    code, redirect_uri: redirectUri, grant_type: 'authorization_code'
  }))
  
  // Get user email
  const user = await getUserEmail(tokenResponse.access_token)
  if (!user.success) return user

  const { email } = user
  const manager = getAccountManager()
  const refreshToken = tokenResponse.refresh_token?.trim() || manager.getRefreshToken(email)
  if (!refreshToken) {
    return { success: false, error: 'No refresh token available. Please run antigravity-usage login again.' }
  }
  
  // Resolve project ID from Cloud Code API (may trigger onboarding if needed)
  let projectId: string | undefined
  try {
    const projectResult = await resolveProjectId(tokenResponse.access_token)
    projectId = projectResult.projectId
    if (projectId) {
      debug('oauth', `Project ID resolved: ${projectId}`)
    } else {
      debug('oauth', 'No project ID obtained (will fetch on demand)')
    }
  } catch (err) {
    debug('oauth', 'Failed to resolve project ID during login (will fetch on demand)', err)
    // Continue without project ID - it will be fetched on demand
  }
  
  // Save tokens using account manager
  const tokens: StoredTokens = {
    accessToken: tokenResponse.access_token,
    refreshToken,
    expiresAt: Date.now() + tokenResponse.expires_in * 1000,
    email,
    projectId
  }
  
  manager.addAccount(tokens, email)
  return user
}

/**
 * Start OAuth login flow
 */
export async function startOAuthFlow(options: OAuthOptions = {}): Promise<OAuthResult> {
  const port = await getAvailablePort(options.port)
  const redirectUri = `http://127.0.0.1:${port}/callback`
  const state = generateState()
  
  debug('oauth', `Starting OAuth flow on port ${port}`)
  
  // Build authorization URL
  const authParams = new URLSearchParams({
    client_id: OAUTH_CONFIG.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: OAUTH_CONFIG.scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state
  })
  
  const authUrl = `${OAUTH_CONFIG.authUrl}?${authParams.toString()}`

  // Manual flow check
  if (options.manual) {
    info('')
    info('MANUAL LOGIN MODE')
    info('1. Copy this URL and open it in your browser:')
    info(authUrl)
    info('')
    info('2. Login with your Google account.')
    info('3. You will be redirected to a localhost URL (which may fail to load).')
    info('4. Copy that ENTIRE localhost URL and paste it below.')
    info('')
    
    const { pastedUrl } = await inquirer.prompt([
      {
        type: 'input',
        name: 'pastedUrl',
        message: 'Paste the full redirect URL here:',
        validate: (input: string) => input.trim().length > 0 ? true : 'Please paste the URL'
      }
    ])
    
    try {
      const url = new URL(pastedUrl.trim())
      const code = url.searchParams.get('code')
      const returnedState = url.searchParams.get('state')
      const errorParam = url.searchParams.get('error')
      
      if (errorParam) {
        return { success: false, error: errorParam }
      }
      
      if (!code || returnedState !== state) {
        return { success: false, error: 'Invalid URL: Missing code or state mismatch' }
      }
      
      return await completeLogin(code, redirectUri)
    } catch (err) {
      if (err instanceof Error) {
        return { success: false, error: err.message }
      }
      return { success: false, error: 'Invalid URL format' }
    }
  }
  
  return new Promise((resolve) => {
    let resolved = false
    
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (resolved) return
      
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
      
      if (url.pathname === '/callback') {
        const code = url.searchParams.get('code')
        const returnedState = url.searchParams.get('state')
        const errorParam = url.searchParams.get('error')
        
        if (errorParam) {
          res.writeHead(400, { 'Content-Type': 'text/html' })
          res.end('<html><body><h1>Login Failed</h1><p>You can close this window.</p></body></html>')
          resolved = true
          server.close()
          resolve({ success: false, error: errorParam })
          return
        }
        
        if (!code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html' })
          res.end('<html><body><h1>Invalid Request</h1><p>State mismatch or missing code.</p></body></html>')
          resolved = true
          server.close()
          resolve({ success: false, error: 'Invalid callback' })
          return
        }
        
        let result: OAuthResult
        try {
          result = await completeLogin(code, redirectUri)
        } catch (err) {
          result = { success: false, error: err instanceof Error ? err.message : 'Unknown error' }
        }

        if (result.success) {
          const email = result.email
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;')
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end(`
            <html>
              <body style="font-family: system-ui; padding: 40px; text-align: center;">
                <h1>Login Successful!</h1>
                <p>You are now logged in as <strong>${email}</strong>.</p>
                <p>You can close this window and return to the terminal.</p>
              </body>
            </html>
          `)
        } else {
          res.writeHead(500, { 'Content-Type': 'text/html' })
          res.end('<html><body><h1>Login Failed</h1><p>Check the terminal for details.</p></body></html>')
        }
        resolved = true
        server.close()
        resolve(result)
      }
    })
    
    server.listen(port, '127.0.0.1', async () => {
      info('')
      info('Opening browser for Google login...')
      info('')
      
      if (options.noBrowser) {
        info('Open this URL in your browser:')
        info(authUrl)
      } else {
        try {
          await open(authUrl)
          info('If the browser did not open, visit this URL:')
          info(authUrl)
        } catch (err) {
          debug('oauth', 'Failed to open browser', err)
          info('Could not open browser. Please visit this URL:')
          info(authUrl)
        }
      }
      
      info('')
      info('Waiting for authentication...')
    })
    
    // Timeout after 2 minutes
    setTimeout(() => {
      if (!resolved) {
        resolved = true
        server.close()
        resolve({ success: false, error: 'Login timed out' })
      }
    }, 2 * 60 * 1000)
  })
}

/**
 * Refresh access token using refresh token
 */
export async function refreshAccessToken(refreshToken: string): Promise<OAuthTokenResponse> {
  debug('oauth', 'Refreshing access token')
  
  return requestTokens(new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  }))
}
