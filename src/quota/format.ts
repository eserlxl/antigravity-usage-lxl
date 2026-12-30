/**
 * Quota output formatting
 */

import Table from 'cli-table3'
import type { QuotaSnapshot, ModelQuotaInfo, QuotaGroupBucketInfo, QuotaGroupSummaryInfo } from './types.js'
import { modelPercentage, timeUntilResetMs } from './values.js'

/**
 * Options for quota formatting
 */
export interface FormatOptions {
  allModels?: boolean
}

/**
 * Format remaining percentage for display
 */
function formatRemaining(quota?: ModelQuotaInfo | QuotaGroupBucketInfo): string {
  if (!quota) return 'N/A'
  const isModel = 'modelId' in quota
  const pct = isModel ? modelPercentage(quota.remainingPercentage) : quota.remainingPercentage
  if ((isModel && quota.isExhausted) || pct === 0) {
    return '❌ EXHAUSTED'
  }
  if (pct === undefined || !Number.isInteger(pct) || pct < 0 || pct > 100) {
    return 'N/A'
  }

  if (pct >= 75) return `🟢 ${pct}%`
  if (pct >= 50) return `🟡 ${pct}%`
  if (pct >= 25) return `🟠 ${pct}%`
  return `🔴 ${pct}%`
}

export function formatResetTime(resetTime?: string): string {
  const ms = timeUntilResetMs(resetTime)
  if (ms === undefined) return 'N/A'
  if (ms < 60_000) return '<1m'

  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`

  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

/** With equal figures the later reset counts, because the model stays blocked until then. */
export function lowestLimit<T extends { remainingPercentage: number; resetTime?: string }>(limits: T[]): T | undefined {
  return [...limits].sort((a, b) =>
    a.remainingPercentage - b.remainingPercentage ||
    (timeUntilResetMs(b.resetTime) ?? 0) - (timeUntilResetMs(a.resetTime) ?? 0))[0]
}

export function lowestBucket(buckets: QuotaGroupBucketInfo[], window: string): QuotaGroupBucketInfo | undefined {
  return lowestLimit(buckets.filter(bucket => bucket.window === window))
}

export function quotaGroupRows(snapshot: QuotaSnapshot, allModels?: boolean) {
  const groups = snapshot.quotaGroups ?? []
  const groupsByName = new Map<string, QuotaGroupSummaryInfo[]>()
  for (const group of groups) {
    const { description } = group
    if (typeof description !== 'string') continue
    for (const entry of description.slice(description.indexOf(':') + 1).split(',')) {
      const name = entry.trim()
      if (name) groupsByName.set(name, [...groupsByName.get(name) ?? [], group])
    }
  }

  const rows: { label: string; groups: QuotaGroupSummaryInfo[] }[] = []
  const unmatched = new Set(groups)
  for (const model of snapshot.models) {
    const matches = groupsByName.get(model.label)
      ?? groupsByName.get(model.label.replace(/ \([^()]+\)$/, ''))
      ?? []
    // A group matched only by hidden models must not reappear as an unmatched group.
    for (const group of matches) unmatched.delete(group)
    if (!allModels && model.isAutocompleteOnly) continue
    rows.push({ label: model.label, groups: matches })
  }
  for (const group of unmatched) {
    rows.push({ label: group.displayName, groups: [group] })
  }
  return rows
}

function formatGroupRow(label: string, buckets: QuotaGroupBucketInfo[]): string[] {
  const fiveHour = lowestBucket(buckets, '5h')
  const weekly = lowestBucket(buckets, 'weekly')
  return [
    label,
    formatRemaining(fiveHour),
    formatResetTime(fiveHour?.resetTime),
    formatRemaining(weekly),
    formatResetTime(weekly?.resetTime)
  ]
}

/**
 * Print quota as a formatted table
 */
export function printQuotaTable(snapshot: QuotaSnapshot, options: FormatOptions = {}): void {
  const timestamp = new Date(snapshot.timestamp).toLocaleString()

  console.log()
  console.log(`📊 Antigravity Quota Status (via ${snapshot.method.toUpperCase()})`)
  console.log(`   Retrieved: ${timestamp}`)

  // Display user info
  if (snapshot.email || snapshot.planType) {
    const userParts: string[] = []
    if (snapshot.email) {
      userParts.push(`👤 ${snapshot.email}`)
    }
    if (snapshot.planType) {
      userParts.push(`📋 Plan: ${snapshot.planType}`)
    }
    console.log(`   ${userParts.join(' | ')}`)
  }

  if (snapshot.promptCredits) {
    const { available, monthly } = snapshot.promptCredits
    console.log(`   Prompt credits: ${available} / ${monthly}`)
  }

  const hasGroups = snapshot.quotaGroups?.length
  // A pipe or a file has no width and gets the wide table.
  const width = process.stdout.columns || Infinity
  const compact = hasGroups && width < 100
  const table = new Table({
    head: compact
      ? ['Model', '5h Left', 'Resets In', 'Week Left', 'Resets In']
      : hasGroups
        ? ['Model', '5h Remaining', '5h Resets In', 'Weekly Remaining', 'Weekly Resets In']
        : ['Model', 'Remaining', 'Resets In'],
    ...(compact && {
      // The four fixed columns and the six borders take 56.
      colWidths: [Math.max(12, width - 56), 14, 11, 14, 11],
      wordWrap: true,
      wrapOnWordBoundary: false
    }),
    style: {
      head: ['cyan'],
      border: ['gray']
    }
  })

  if (hasGroups) {
    for (const { label, groups } of quotaGroupRows(snapshot, options.allModels)) {
      table.push(formatGroupRow(label, groups.flatMap(group => group.buckets)))
    }
  } else {
    for (const model of snapshot.models) {
      if (!options.allModels && model.isAutocompleteOnly) continue
      table.push([model.label, formatRemaining(model), formatResetTime(model.resetTime)])
    }
  }

  if (table.length > 0) {
    console.log(table.toString())
  } else {
    console.log('No model quota information available.')
    if (!options.allModels && snapshot.models.some(m => m.isAutocompleteOnly)) {
      console.log('Tip: Use --all-models to see autocomplete models.')
    }
  }

  console.log()
}

/**
 * Print quota as JSON
 */
export function printQuotaJson(snapshot: QuotaSnapshot): void {
  console.log(JSON.stringify(snapshot, null, 2))
}
