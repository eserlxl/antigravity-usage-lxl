/**
 * Accounts module exports
 */

// Types
export * from './types.js'

// Storage operations
export {
  ensureAccountsDir,
  ensureAccountDir,
  accountExists,
  listAccountEmails,
  saveAccountTokens,
  loadAccountTokens,
  saveAccountMetadata,
  loadAccountMetadata,
  updateLastUsed,
  saveAccountCache,
  loadAccountCache,
  deleteAccount
} from './storage.js'

// Config operations 
export {
  loadConfig,
  saveConfig,
  getActiveAccountEmail,
  setActiveAccountEmail,
  getCacheTTL
} from './config.js'

// Cache operations
export {
  saveCache,
  loadCache
} from './cache.js'

// Manager
export { 
  AccountManager, 
  getAccountManager 
} from './manager.js'
