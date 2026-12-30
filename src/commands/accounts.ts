/**
 * Accounts command - manage multiple accounts
 */

import { getAccountManager } from '../accounts/index.js'
import { getTokenManagerForAccount, resetTokenManager } from '../google/token-manager.js'
import { renderAccountsTable } from '../render/table.js'
import { NetworkError, TokenRefreshError } from '../core/errors.js'
import { success, warn, error as logError, info } from '../core/logger.js'
import { ask } from '../core/prompt.js'

interface RemoveOptions {
  force?: boolean
}

interface RefreshOptions {
  all?: boolean
}

/**
 * List all accounts
 */
export function listAccountsCommand(): void {
  const manager = getAccountManager()
  const summaries = manager.getAccountSummaries()
  
  renderAccountsTable(summaries)
}

/**
 * Switch active account
 */
export function switchAccountCommand(email: string): void {
  const manager = getAccountManager()
  
  // Check if account exists
  if (!manager.hasAccount(email)) {
    logError(`Account '${email}' not found.`)
    
    const emails = manager.getAccountEmails()
    if (emails.length > 0) {
      console.log('\nAvailable accounts:')
      for (const e of emails) {
        console.log(`  - ${e}`)
      }
    } else {
      info('\nNo accounts found. Run `antigravity-usage login` to add one.')
    }
    
    process.exit(1)
  }
  
  // Switch account
  const switched = manager.setActiveAccount(email)
  
  if (switched) {
    success(`Switched to account: ${email}`)
  } else {
    logError(`Failed to switch to account: ${email}`)
    process.exit(1)
  }
}

/**
 * Remove an account
 */
export async function removeAccountCommand(email: string, options: RemoveOptions): Promise<void> {
  const manager = getAccountManager()
  
  // Check if account exists
  if (!manager.hasAccount(email)) {
    logError(`Account '${email}' not found.`)
    process.exit(1)
  }
  
  if (!options.force) {
    if (!process.stdin.isTTY) {
      logError('Removal requires a terminal. Use --force to skip confirmation.')
      process.exitCode = 1
      return
    }

    const answer = await ask(`Remove account '${email}' and all its data? [y/N] `)
    if (!['y', 'yes'].includes((answer ?? '').trim().toLowerCase())) {
      info('Removal cancelled.')
      process.exitCode = 1
      return
    }
  }
  
  const removed = manager.removeAccount(email)
  
  if (removed) {
    resetTokenManager()
    success(`Account '${email}' removed.`)
    
    // Show remaining accounts
    const remaining = manager.getAccountEmails()
    if (remaining.length > 0) {
      const active = manager.getActiveEmail()
      console.log(`\nActive account: ${active || 'none'}`)
      console.log(`Remaining accounts: ${remaining.length}`)
    } else {
      info('\nNo accounts remaining. Run `antigravity-usage login` to add one.')
    }
  } else {
    logError(`Failed to remove account: ${email}`)
    process.exitCode = 1
  }
}

/**
 * Show current active account
 */
export function currentAccountCommand(): void {
  const manager = getAccountManager()
  const active = manager.getActiveEmail()
  
  if (active) {
    console.log()
    console.log(`📍 Active account: ${active}`)
    
    // Get account info
    const account = manager.getAccountInfo(active)
    if (account) {
      const statusIcon = account.status === 'valid' ? '✅' :
                        account.status === 'expired' ? '⚠️' : '❌'
      console.log(`   Status: ${statusIcon} ${account.status}`)

      if (account.tokens?.expiresAt) {
        const expiresAt = new Date(account.tokens.expiresAt).toLocaleString()
        console.log(`   Token expires: ${expiresAt}`)
      }
    }
    if (!account?.tokens) {
      warn('The credentials of this account are missing or damaged.')
      info('\nRun `antigravity-usage login` to log in again.')
      if (manager.getAccountEmails().some(email => email !== active)) {
        info('Or run `antigravity-usage accounts switch <email>` to use another account.')
      }
    }
    console.log()
  } else {
    warn('No active account set.')
    
    const emails = manager.getAccountEmails()
    if (emails.length > 0) {
      console.log('\nAvailable accounts:')
      for (const e of emails) {
        console.log(`  - ${e}`)
      }
      info('\nRun `antigravity-usage accounts switch <email>` to set an active account.')
    } else {
      info('\nRun `antigravity-usage login` to add an account.')
    }
  }
}

function refreshFailure(err: unknown): string {
  if (err instanceof NetworkError || (err instanceof TokenRefreshError && err.isRetryable)) {
    return `${err.message} Please try again later.`
  }
  return err instanceof Error ? err.message : 'Unknown error'
}

/**
 * Refresh account tokens
 */
export async function refreshAccountCommand(email: string | undefined, options: RefreshOptions): Promise<void> {
  if (options.all && email !== undefined) {
    logError('Cannot combine an account email with --all.')
    process.exitCode = 1
    return
  }

  const manager = getAccountManager()
  
  // Refresh all accounts
  if (options.all) {
    const emails = manager.getAccountEmails()
    
    if (emails.length === 0) {
      warn('No accounts to refresh.')
      return
    }
    
    console.log(`\n🔄 Refreshing ${emails.length} account(s)...\n`)
    
    let refreshedCount = 0
    let validCount = 0
    let failCount = 0
    
    for (const e of emails) {
      try {
        const tokenManager = getTokenManagerForAccount(e)
        if (tokenManager.isTokenExpired()) {
          await tokenManager.refreshToken()
          success(e)
          refreshedCount++
        } else {
          info(`⏭️  ${e} (token still valid)`)
          validCount++
        }
      } catch (err) {
        logError(`${e}: ${refreshFailure(err)}`)
        failCount++
      }
    }
    
    resetTokenManager()
    
    console.log()
    if (failCount > 0) {
      warn(`Failed to refresh ${failCount} of ${emails.length} account(s).`)
      process.exitCode = 1
    } else {
      const parts: string[] = []
      if (refreshedCount > 0) parts.push(`${refreshedCount} account(s) refreshed`)
      if (validCount > 0) parts.push(`${validCount} ${refreshedCount > 0 ? '' : 'account(s) '}still valid`)
      success(`${parts.join(', ')}.`)
    }
    return
  }
  
  // Refresh specific or active account
  const targetEmail = email ?? manager.getActiveEmail()
  
  if (!targetEmail) {
    logError('No account specified and no active account.')
    info('Usage: antigravity-usage accounts refresh <email>')
    info('   or: antigravity-usage accounts refresh --all')
    process.exit(1)
  }
  
  if (!manager.hasAccount(targetEmail)) {
    logError(`Account '${targetEmail}' not found.`)
    process.exit(1)
  }
  
  console.log(`\n🔄 Refreshing ${targetEmail}...`)
  
  try {
    const tokenManager = getTokenManagerForAccount(targetEmail)
    
    if (!tokenManager.isTokenExpired()) {
      info(`Token for ${targetEmail} is still valid.`)
      return
    }
    
    await tokenManager.refreshToken()
    resetTokenManager()
    success(`Token refreshed for ${targetEmail}`)
  } catch (err) {
    logError(`${targetEmail}: ${refreshFailure(err)}`)
    process.exit(1)
  }
}
