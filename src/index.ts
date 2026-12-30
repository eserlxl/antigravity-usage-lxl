/**
 * antigravity-usage CLI entry point
 */

import { Command, InvalidArgumentError, Option } from 'commander'
import { version } from './version'
import { error as logError, setDebugMode } from './core/logger.js'

// Import commands
import { loginCommand } from './commands/login.js'
import { logoutCommand } from './commands/logout.js'
import { statusCommand } from './commands/status.js'
import { quotaCommand } from './commands/quota.js'
import { doctorCommand } from './commands/doctor.js'
import {
  currentAccountCommand, listAccountsCommand,
  refreshAccountCommand, removeAccountCommand, switchAccountCommand
} from './commands/accounts.js'

function parseAccount(value: string): string {
  if (!value.trim()) {
    throw new InvalidArgumentError('Account email cannot be empty.')
  }
  return value
}

function parsePort(value: string): number {
  const port = Number(value)
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new InvalidArgumentError('Port must be a decimal number from 1 to 65535.')
  }
  return port
}

function configureLoginCommand(command: Command): Command {
  return command
    .option('--no-browser', 'Do not open browser, print URL instead')
    .option('--manual', 'Manual login flow (copy-paste URL)')
    .option('-p, --port <port>', 'Port for OAuth callback server', parsePort)
    .action(loginCommand)
}

const program = new Command()
let actionStarted = false

program
  .name('antigravity-usage')
  .allowExcessArguments(false)
  .description('CLI tool to check Antigravity model quota')
  .version(version)
  .option('--debug', 'Enable debug mode')
  .hook('preAction', (thisCommand) => {
    actionStarted = true
    const opts = thisCommand.opts()
    if (opts.debug) {
      setDebugMode(true)
    }
  })

// Login command
configureLoginCommand(
  program
    .command('login')
    .description('Authenticate with Google (adds a new account)')
)

// Logout command
program
  .command('logout')
  .argument('[email]', 'Account to log out', parseAccount)
  .description('Remove stored credentials')
  .option('--all', 'Logout from all accounts')
  .action((email, options) => logoutCommand(options, email))

// Status command
program
  .command('status')
  .description('Show current authentication status')
  .option('--all', 'Show status for all accounts')
  .option('-a, --account <email>', 'Show status for specific account', parseAccount)
  .action(statusCommand)

// Quota command (default)
program
  .command('quota', { isDefault: true })
  .description('Fetch and display quota information')
  .option('--json', 'Output as JSON')
  .addOption(new Option('-m, --method <method>', 'Quota method')
    .choices(['auto', 'local', 'agy', 'google']).default('auto'))
  .option('--all', 'Show quota for all accounts, from Google or the cache')
  .option('-a, --account <email>', 'Show quota for specific account, from Google', parseAccount)
  .option('--refresh', 'With --all, ignore the cache')
  .option('--all-models', 'Include autocomplete models (Gemini 2.5) in quota display')
  .action(quotaCommand)

// Accounts command with subcommands
const accountsCmd = program
  .command('accounts')
  .description('Manage multiple accounts')
  .action(listAccountsCommand)

accountsCmd
  .command('list')
  .description('List all accounts')
  .action(listAccountsCommand)

configureLoginCommand(
  accountsCmd
    .command('add')
    .description('Add a new account (triggers OAuth login)')
)

accountsCmd
  .command('switch')
  .argument('<email>', 'Account to switch to', parseAccount)
  .description('Switch to a different account')
  .action(switchAccountCommand)

accountsCmd
  .command('remove')
  .argument('<email>', 'Account to remove', parseAccount)
  .description('Remove an account')
  .option('--force', 'Skip confirmation')
  .action(removeAccountCommand)

accountsCmd
  .command('current')
  .description('Show current active account')
  .action(currentAccountCommand)

accountsCmd
  .command('refresh')
  .argument('[email]', 'Account to refresh', parseAccount)
  .description('Refresh account tokens')
  .option('--all', 'Refresh all accounts')
  .action(refreshAccountCommand)

// Doctor command
program
  .command('doctor')
  .description('Run diagnostics and show configuration')
  .action(doctorCommand)

// Parse and run
try {
  await program.parseAsync()
} catch (err) {
  // Commander reports argument errors before dispatching the action.
  if (!actionStarted) throw err
  logError(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
}

