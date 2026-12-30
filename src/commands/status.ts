/**
 * Status command - show current login status
 */

import { getTokenManager, getTokenManagerForAccount } from '../google/token-manager.js'
import { getAccountManager } from '../accounts/index.js'
import { maskEmail, maskToken } from '../core/mask.js'
import { info, warn, error as logError, isDebugMode } from '../core/logger.js'
import Table from 'cli-table3'

interface StatusOptions {
  all?: boolean
  account?: string
}

/**
 * Show status for a single account
 */
function showSingleAccountStatus(email?: string): void {
  const tokenManager = email 
    ? getTokenManagerForAccount(email)
    : getTokenManager()
  
  console.log()
  console.log('📍 Antigravity Usage Status')
  console.log('─'.repeat(40))
  
  const status = tokenManager.getStatus()
  if (status === 'invalid') {
    warn('Not logged in')
    console.log()
    info('Run `antigravity-usage login` to authenticate.')
    console.log()
    return
  }
  
  const accountEmail = tokenManager.getEmail()
  const expiresAt = tokenManager.getExpiresAt()
  
  console.log(`${status === 'expired' ? '⚠️' : '✅'} Logged in: Yes`)
  
  if (accountEmail) {
    console.log(`📧 Email: ${maskEmail(accountEmail)}`)
  }
  
  if (expiresAt) {
    const expiryStr = expiresAt.toLocaleString()
    const suffix = status === 'expired' ? ' (expired/expiring soon)' : ''
    console.log(`⏰ Token expires: ${expiryStr}${suffix}`)
  }
  
  // Debug mode shows more detail
  if (isDebugMode()) {
    const tokens = email 
      ? getAccountManager().getTokens(email)
      : getAccountManager().getActiveTokens()
    if (tokens) {
      console.log()
      console.log('Debug info:')
      console.log(`  Access token: ${maskToken(tokens.accessToken)}`)
      console.log(`  Refresh token: ${maskToken(tokens.refreshToken)}`)
    }
  }
  
  console.log()
}

/**
 * Show status for all accounts
 */
function showAllAccountsStatus(): void {
  const manager = getAccountManager()
  const emails = manager.getAccountEmails()
  const activeEmail = manager.getActiveEmail()
  
  console.log()
  console.log('📍 Antigravity Usage Status - All Accounts')
  console.log('═'.repeat(60))
  
  if (emails.length === 0) {
    warn('No accounts found.')
    console.log()
    info('Run `antigravity-usage login` to add an account.')
    console.log()
    return
  }
  
  const table = new Table({
    head: ['Account', 'Status', 'Token Expiry'],
    wordWrap: true,
    wrapOnWordBoundary: false,
    style: {
      head: ['cyan'],
      border: ['gray']
    },
    colWidths: [30, 12, 28]
  })
  
  for (const email of emails) {
    const tokenManager = getTokenManagerForAccount(email)
    const isActive = email === activeEmail
    const nameDisplay = isActive ? `${email} [*]` : email
    
    const status = tokenManager.getStatus()
    table.push([
      nameDisplay,
      status === 'valid' ? '✅' : status === 'expired' ? '⚠️' : '❌',
      status === 'invalid' ? 'Invalid or missing' : tokenManager.getExpiresAt()?.toLocaleString() ?? '-'
    ])
  }
  
  console.log(table.toString())
  console.log()
  console.log('[*] = active account')
  console.log()
}

export function statusCommand(options: StatusOptions = {}): void {
  if (options.all && options.account !== undefined) {
    logError('Cannot combine --account with --all.')
    process.exitCode = 1
    return
  }

  if (options.all) {
    showAllAccountsStatus()
    return
  }
  
  if (options.account !== undefined) {
    const manager = getAccountManager()
    if (!options.account || !manager.hasAccount(options.account)) {
      warn(`Account '${options.account}' not found.`)
      process.exitCode = 1
      return
    }
    showSingleAccountStatus(options.account)
    return
  }
  
  showSingleAccountStatus()
}
