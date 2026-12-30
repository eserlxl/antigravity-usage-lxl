/**
 * Logout command - remove account(s)
 */

import { getAccountManager } from '../accounts/index.js'
import { deleteLegacyTokens } from '../accounts/storage.js'
import { loadLegacyTokens } from '../google/storage.js'
import { resetTokenManager } from '../google/token-manager.js'
import { success, warn, info, error as logError } from '../core/logger.js'

interface LogoutOptions {
  all?: boolean
}

export function logoutCommand(options: LogoutOptions, email?: string): void {
  if (options.all && email !== undefined) {
    logError('Cannot combine an account email with --all.')
    process.exitCode = 1
    return
  }

  const manager = getAccountManager()
  if (email !== undefined && (!email || !manager.hasAccount(email))) {
    warn(`Account '${email}' not found.`)
    process.exitCode = 1
    return
  }

  const active = email ?? manager.getActiveEmail()
  const target = active && manager.hasAccount(active) ? active : null
  if (options.all || !target) {
    try {
      const { removed, failed } = options.all ? manager.removeAllAccounts() : { removed: 0, failed: [] }
      if (failed.length > 0) {
        logError(`Could not log out of ${failed.join(', ')}.`)
        process.exitCode = 1
        // A matching copy was already handled by removeAccount.
        const legacy = loadLegacyTokens()
        if (legacy?.email && failed.includes(legacy.email)) return
      }

      const count = removed + (deleteLegacyTokens() ? 1 : 0)
      if (failed.length > 0) return
      if (count > 0) {
        success(`Logged out of ${count} account(s).`)
      } else {
        warn(options.all ? 'No accounts to log out.' : 'Not logged in.')
      }
    } catch (err) {
      logError((err as Error).message)
      process.exitCode = 1
    } finally {
      resetTokenManager()
    }
    return
  }

  if (!manager.removeAccount(target)) {
    logError(`Could not log out of ${target}.`)
    process.exitCode = 1
    return
  }

  resetTokenManager()
  success(`Logged out of ${target}.`)
  if (manager.getAccountEmails().length > 0) {
    const next = manager.getActiveEmail() || 'none'
    info(email ? `Active account: ${next}` : `Switched to: ${next}`)
  }
}
