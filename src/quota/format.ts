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
 * Format milliseconds to human readable time
 */
function formatTimeUntilReset(ms?: number): string {
  if (ms === undefined || ms <= 0) return 'N/A'

  const hours = Math.floor(ms / (1000 * 60 * 60))
  const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60))

  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m`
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

function formatResetTime(quota?: ModelQuotaInfo | QuotaGroupBucketInfo): string {
  if (!quota) return 'N/A'
  const ms = quota.resetTime
    ? timeUntilResetMs(quota.resetTime)
    : 'timeUntilResetMs' in quota ? quota.timeUntilResetMs : undefined
  if (!ms) return 'N/A'

  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`
  return formatTimeUntilReset(ms)
}

function formatGroupRow(label: string, group?: QuotaGroupSummaryInfo, model?: ModelQuotaInfo): string[] {
  const fiveHour = group?.buckets.find(bucket => bucket.window === '5h') ?? model
  const weekly = group?.buckets.find(bucket => bucket.window === 'weekly')
  return [
    label,
    formatRemaining(fiveHour),
    formatResetTime(fiveHour),
    formatRemaining(weekly),
    formatResetTime(weekly)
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

  const groups = snapshot.quotaGroups ?? []
  const groupByName = new Map<string, QuotaGroupSummaryInfo>()
  for (const group of groups) {
    const description = group.description ?? ''
    const colon = description.indexOf(':')
    if (colon < 0) continue
    for (const entry of description.slice(colon + 1).split(',')) {
      const name = entry.trim()
      if (name) groupByName.set(name, group)
    }
  }

  const table = new Table({
    head: groups.length
      ? ['Model', '5h Remaining', '5h Resets In', 'Weekly Remaining', 'Weekly Resets In']
      : ['Model', 'Remaining', 'Resets In'],
    style: {
      head: ['cyan'],
      border: ['gray']
    }
  })

  const unmatched = new Set(groups)
  for (const model of snapshot.models) {
    const group = groupByName.get(model.label)
      ?? groupByName.get(model.label.replace(/ \([^()]+\)$/, ''))
    // Hidden autocomplete models still account for their group's limits.
    if (group) unmatched.delete(group)
    if (!options.allModels && model.isAutocompleteOnly) continue

    table.push(groups.length
      ? formatGroupRow(model.label, group, model)
      : [model.label, formatRemaining(model), formatTimeUntilReset(model.timeUntilResetMs)])
  }
  for (const group of unmatched) {
    table.push(formatGroupRow(group.displayName, group))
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
