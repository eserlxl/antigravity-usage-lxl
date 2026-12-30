import type { PromptCreditsInfo, QuotaSnapshot } from './types.js'

export function hasQuotaFigures(snapshot: QuotaSnapshot): boolean {
  return Boolean(snapshot.quotaGroups?.some(group => group.buckets.length > 0)) ||
    snapshot.models.some(model => Number.isFinite(model.remainingPercentage) || model.isExhausted === true)
}

export function modelFraction(value: unknown, resetTime?: string): number | undefined {
  // Proto3 can omit a zero fraction while still sending the reset time.
  if (value === undefined && resetTime && !Number.isNaN(Date.parse(resetTime))) return 0
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.max(0, Math.min(1, value))
}

export function promptCredits(available: unknown, monthly: unknown): PromptCreditsInfo | undefined {
  if (typeof available !== 'number' || typeof monthly !== 'number' || available < 0 || monthly <= 0) return undefined
  const credits = {
    available,
    monthly,
    usedPercentage: (monthly - available) / monthly,
    remainingPercentage: available / monthly
  }
  return Object.values(credits).every(Number.isFinite) ? credits : undefined
}

export function bucketPercentage(value: unknown): number | undefined {
  const fraction = modelFraction(value)
  if (fraction === undefined || fraction === 0) return fraction

  // Compare in fraction units because 0.145 * 100 falls just below 14.5.
  const whole = Math.floor(fraction * 100)
  return Math.max(1, fraction >= (whole + 0.5) / 100 ? whole + 1 : whole)
}

export function modelPercentage(fraction?: number): number | undefined {
  // An invalid fraction in a stored snapshot has no reliable display value.
  if (typeof fraction !== 'number' || fraction < 0 || fraction > 1) return undefined
  return bucketPercentage(fraction)
}

export function timeUntilResetMs(resetTime?: string): number | undefined {
  if (typeof resetTime !== 'string') return undefined
  const ms = Date.parse(resetTime) - Date.now()
  return ms > 0 ? ms : undefined
}

export function hasValidModelLabel(model: unknown): model is Record<string, unknown> & { label?: string; displayName?: string } {
  if (typeof model !== 'object' || model === null || Array.isArray(model)) return false
  const { label, displayName } = model as Record<string, unknown>
  return (label === undefined || typeof label === 'string') &&
    (displayName === undefined || typeof displayName === 'string')
}

export function isAutocompleteOnly(modelId: string, label: string): boolean {
  return modelId.includes('gemini-2.5') || label.includes('Gemini 2.5')
}
