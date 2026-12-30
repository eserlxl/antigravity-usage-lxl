/**
 * Table rendering utilities for multi-account displays
 */

import Table from 'cli-table3'
import type { AccountSummary } from '../accounts/types.js'
import { formatResetTime, lowestBucket, lowestLimit, quotaGroupRows } from '../quota/format.js'
import type { QuotaSnapshot } from '../quota/types.js'
import { modelPercentage } from '../quota/values.js'

/**
 * Format relative time (e.g., "2 hours ago")
 */
function formatRelativeTime(isoDate: string | null): string {
  if (!isoDate) return 'Never'

  const date = new Date(isoDate)
  const now = Date.now()
  const diffMs = now - date.getTime()

  const minutes = Math.floor(diffMs / (1000 * 60))
  const hours = Math.floor(diffMs / (1000 * 60 * 60))
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (minutes < 1) return diffMs > 0 ? '<1m ago' : 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (hours < 24) return `${hours}h ago`
  if (days === 1) return '1d ago'
  return `${days} days ago`
}

/**
 * Format status icon
 */
function formatStatus(status: string): string {
  switch (status) {
    case 'valid': return '✅'
    case 'expired': return '⚠️'
    case 'invalid': return '❌'
    default: return '❓'
  }
}

/**
 * Format credits display
 */
function formatCredits(credits: { used: number; limit: number } | null | undefined): string {
  if (!credits) return '-'
  return `${credits.limit - credits.used} / ${credits.limit}`
}

/**
 * Render accounts list as a table
 */
export function renderAccountsTable(accounts: AccountSummary[]): void {
  if (accounts.length === 0) {
    console.log('\n📭 No accounts found.')
    console.log('\n💡 Run `antigravity-usage login` to add an account.\n')
    return
  }

  console.log('\n📊 Antigravity Accounts')
  console.log('═'.repeat(60))

  const totalWidth = process.stdout.columns || 80
  const isSmallTerminal = totalWidth < 90

  // Dynamic column widths
  // If small terminal, use tighter packing
  const colWidths = isSmallTerminal
    ? [25, 8, 12, 12] // Tighter widths for < 90 cols
    : [30, 10, 15, 15] // Standard widths

  // Ensure we don't exceed total width with borders (approx 10 chars)
  // If extremely small, let cli-table handle auto-sizing (pass undefined)
  const finalColWidths = totalWidth < 60 ? undefined : colWidths

  const tableOptions: Table.TableConstructorOptions = {
    head: ['Account', 'Status', 'Credits', 'Last Used'],
    wordWrap: true,
    wrapOnWordBoundary: false,
    style: {
      head: ['cyan'],
      border: ['gray']
    }
  }

  if (finalColWidths) {
    tableOptions.colWidths = finalColWidths
  }

  const table = new Table(tableOptions)

  for (const account of accounts) {
    const nameDisplay = account.isActive
      ? `[*] ${account.email}`
      : account.email

    table.push([
      nameDisplay,
      formatStatus(account.status),
      formatCredits(account.cachedCredits),
      formatRelativeTime(account.lastUsed)
    ])
  }

  console.log(table.toString())
  console.log('\n[*] = active account\n')
}

/**
 * Quota result for all accounts display
 */
export interface AllAccountsQuotaResult {
  email: string
  isActive: boolean
  status: 'success' | 'error' | 'cached'
  error?: string
  snapshot?: QuotaSnapshot
  cacheAge?: number
}

/**
 * Format quota remaining bar
 */
function formatQuotaRemainingBar(remainingPercentage: number | undefined, resetTime?: string): string {
  const width = 10
  const filledChar = '█'
  const emptyChar = '░'

  if (remainingPercentage === undefined || !Number.isInteger(remainingPercentage) ||
      remainingPercentage < 0 || remainingPercentage > 100) {
    return `${emptyChar.repeat(width)} N/A`
  }

  const filled = Math.max(0, Math.min(width, Math.round((remainingPercentage / 100) * width)))
  const empty = width - filled

  const bar = `${filledChar.repeat(filled)}${emptyChar.repeat(empty)} ${remainingPercentage}%`
  const reset = remainingPercentage < 100 ? formatResetTime(resetTime) : 'N/A'
  return reset === 'N/A' ? bar : `${bar}\nresets ${reset}`
}

/**
 * Options for quota rendering
 */
export interface RenderOptions {
  allModels?: boolean
}

function quotaColumns(snapshot: QuotaSnapshot | undefined, allModels?: boolean) {
  if (snapshot?.quotaGroups?.length) {
    const groups = new Set(quotaGroupRows(snapshot, allModels).flatMap(row => row.groups))
    const buckets = [...groups].flatMap(group => group.buckets)
    const limits = [lowestBucket(buckets, '5h'), lowestBucket(buckets, 'weekly')]
    const [fiveHour, weekly] = limits.map(limit =>
      limit ? formatQuotaRemainingBar(limit.remainingPercentage, limit.resetTime) : '-')
    return { sortValue: lowestLimit(limits.filter(limit => limit !== undefined))?.remainingPercentage ?? -1, fiveHour, weekly }
  }

  const models = snapshot?.models?.filter(m => allModels || !m.isAutocompleteOnly) ?? []
  const lowest = lowestLimit(models.flatMap(({ isExhausted, remainingPercentage: fraction, resetTime }) => {
    const remainingPercentage = isExhausted ? 0 : modelPercentage(fraction)
    return remainingPercentage === undefined ? [] : [{ remainingPercentage, resetTime }]
  }))
  return {
    sortValue: lowest?.remainingPercentage ?? -1,
    fiveHour: models.length ? formatQuotaRemainingBar(lowest?.remainingPercentage, lowest?.resetTime) : '-',
    weekly: '-'
  }
}

/**
 * Render quota for all accounts as a table
 */
export function renderAllQuotaTable(results: AllAccountsQuotaResult[], options: RenderOptions = {}): void {
  if (results.length === 0) {
    console.log('\n📭 No accounts found.')
    console.log('\n💡 Run `antigravity-usage login` to add an account.\n')
    return
  }

  const showWeekly = results.some(result => result.snapshot?.quotaGroups?.length)
  const sortedResults = results.map(result => ({
    result,
    ...quotaColumns(result.snapshot, options.allModels)
  })).sort((a, b) => {
    if (a.result.status === 'error') return b.result.status === 'error' ? 0 : 1
    if (b.result.status === 'error') return -1
    return b.sortValue - a.sortValue
  })

  console.log('\n📊 Quota Overview - All Accounts')
  console.log('═'.repeat(70))

  const totalWidth = process.stdout.columns || 80

  let colWidths: number[] | undefined

  if (totalWidth < 80) {
    colWidths = undefined
  } else if (totalWidth < 100) {
    colWidths = showWeekly ? [21, 8, 10, 17, 18] : [25, 8, 12, 18]
  } else {
    colWidths = showWeekly ? [30, 14, 14, 18, 18] : [30, 14, 15, 20]
  }

  const tableOptions: Table.TableConstructorOptions = {
    head: showWeekly
      ? ['Account', 'Source', 'Credits', '5h Remaining', 'Weekly Remaining']
      : ['Account', 'Source', 'Credits', 'Quota Remaining'],
    wordWrap: true,
    wrapOnWordBoundary: false,
    style: {
      head: ['cyan'],
      border: ['gray']
    }
  }

  if (colWidths) {
    tableOptions.colWidths = colWidths
  }

  const table = new Table(tableOptions)

  const errors: string[] = []
  const staleReasons: string[] = []

  for (const { result, fiveHour, weekly } of sortedResults) {
    const nameDisplay = result.isActive
      ? `[*] ${result.email}`
      : result.email

    if (result.status === 'error') {
      table.push([
        nameDisplay,
        '-',
        '-',
        result.error || 'Error',
        ...(showWeekly ? ['-'] : [])
      ])
      errors.push(`${result.email}: ${result.error}`)
    } else {
      const snapshot = result.snapshot
      let source = snapshot?.method.toUpperCase() || '-'
      if (result.status === 'cached') {
        const age = formatCacheAge(result.cacheAge)
        source = totalWidth < 100 ? `${source[0]} ${age}` : `${source} (${age})`
        if (result.error) staleReasons.push(`${result.email}: ${result.error}`)
      }

      // Get credits
      let credits = '-'
      if (snapshot?.promptCredits) {
        const pc = snapshot.promptCredits
        credits = `${pc.available} / ${pc.monthly}`
      }

      table.push([
        nameDisplay,
        source,
        credits,
        fiveHour,
        ...(showWeekly ? [weekly] : [])
      ])
    }
  }

  console.log(table.toString())

  // Show errors if any
  if (errors.length > 0) {
    console.log(`\n⚠️  ${errors.length} account(s) had errors:`)
    for (const err of errors) {
      console.log(`   - ${err}`)
    }
  }

  if (staleReasons.length > 0) {
    console.log(`\n⚠️  Saved figures are shown for ${staleReasons.length} account(s) because the request failed:`)
    for (const reason of staleReasons) {
      console.log(`   - ${reason}`)
    }
  }

  console.log('\n[*] = active account')
  if (results.some(result => result.status === 'cached')) {
    console.log(`${totalWidth < 100 ? 'L = LOCAL, G = GOOGLE. ' : ''}A time after the source is the age of saved figures.`)
  }
  console.log('💡 Use --refresh to fetch latest data\n')
}

function formatCacheAge(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '?'
  if (seconds < 60) return seconds > 0 ? '<1m' : '0s'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h`
}
