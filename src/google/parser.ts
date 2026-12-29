/**
 * Parser for Cloud Code API responses
 */

import { debug } from '../core/logger.js'
import type { QuotaSnapshot, ModelQuotaInfo, PromptCreditsInfo, QuotaGroupSummaryInfo } from '../quota/types.js'
import type {
  LoadCodeAssistResponse,
  FetchAvailableModelsResponse,
  ModelInfo,
  QuotaGroup,
  RetrieveUserQuotaSummaryResponse
} from './cloudcode.js'

/**
 * Parse reset time string to milliseconds until reset
 */
function parseResetTime(resetTime?: string): number | undefined {
  if (!resetTime) return undefined

  try {
    const resetDate = new Date(resetTime)
    const now = Date.now()
    const diff = resetDate.getTime() - now
    return diff > 0 ? diff : undefined
  } catch {
    return undefined
  }
}

/**
 * Parse model info into ModelQuotaInfo
 */
function parseModelInfo(modelId: string, model: ModelInfo): ModelQuotaInfo {
  const quotaInfo = model.quotaInfo

  // In proto3 JSON serialization, remainingFraction: 0 is omitted as default value when exhausted,
  // but resetTime is still present.
  let remainingPercentage = quotaInfo?.remainingFraction
  let isExhausted = quotaInfo?.isExhausted ?? (quotaInfo?.remainingFraction === 0)

  if (remainingPercentage === undefined && quotaInfo?.resetTime) {
    remainingPercentage = 0
    isExhausted = true
  }

  return {
    label: model.displayName || model.label || modelId,
    modelId: modelId,
    remainingPercentage,
    isExhausted,
    resetTime: quotaInfo?.resetTime,
    timeUntilResetMs: parseResetTime(quotaInfo?.resetTime),
    isAutocompleteOnly: modelId.includes('gemini-2.5') || (model.displayName || '').includes('Gemini 2.5')
  }
}

/**
 * Parse prompt credits from loadCodeAssist response
 */
function parsePromptCredits(response: LoadCodeAssistResponse): PromptCreditsInfo | undefined {
  const monthly = response.planInfo?.monthlyPromptCredits
  const available = response.availablePromptCredits

  if (typeof monthly !== 'number' || typeof available !== 'number') {
    return undefined
  }

  const used = monthly - available
  const usedPercentage = monthly > 0 ? used / monthly : 0
  const remainingPercentage = monthly > 0 ? available / monthly : 0

  const credits = {
    available,
    monthly,
    usedPercentage,
    remainingPercentage
  }
  return Object.values(credits).every(Number.isFinite) ? credits : undefined
}

export function parseQuotaGroups(summary: RetrieveUserQuotaSummaryResponse): QuotaGroupSummaryInfo[] {
  if (!Array.isArray(summary?.groups)) {
    throw new Error('Invalid quota group summary')
  }
  return summary.groups.map(parseQuotaGroup).filter(group => group.buckets.length > 0)
}

function parseQuotaGroup(group: QuotaGroup): QuotaGroupSummaryInfo {
  if (
    typeof group.displayName !== 'string' ||
    (group.description !== undefined && typeof group.description !== 'string') ||
    (group.buckets !== undefined && !Array.isArray(group.buckets))
  ) {
    throw new Error('Invalid quota group')
  }
  return {
    displayName: group.displayName,
    description: group.description,
    buckets: (group.buckets ?? []).flatMap(bucket => {
      // Proto3 may omit the fraction when a bucket is exhausted.
      const { remainingFraction: fraction = 0, resetTime } = bucket
      if (
        !Number.isFinite(fraction) ||
        typeof bucket.window !== 'string' ||
        typeof bucket.bucketId !== 'string' ||
        typeof bucket.displayName !== 'string' ||
        (bucket.description !== undefined && typeof bucket.description !== 'string') ||
        (resetTime !== undefined && (typeof resetTime !== 'string' || isNaN(Date.parse(resetTime))))
      ) {
        throw new Error('Invalid quota bucket')
      }
      if (bucket.window !== '5h' && bucket.window !== 'weekly') {
        debug('parser', `Skipping unsupported quota window: ${bucket.window}`)
        return []
      }
      return {
        bucketId: bucket.bucketId,
        displayName: bucket.displayName,
        window: bucket.window,
        resetTime,
        description: bucket.description,
        remainingPercentage: Math.round(Math.max(0, Math.min(1, fraction)) * 100)
      }
    })
  }
}

/**
 * Check if a model should be shown in quota display
 * Filter out internal models and only show recommended ones
 */
function shouldShowModel(modelId: string, model: ModelInfo): boolean {
  // Skip internal models
  if (modelId.startsWith('chat_') || modelId.startsWith('tab_')) {
    return false
  }
  // Skip image generation models
  if (modelId.includes('image')) {
    return false
  }
  // Skip internal/experimental models
  if (modelId.startsWith('rev')) {
    return false
  }
  // Skip lite models that are just for specific features
  if (modelId.includes('mquery') || modelId.includes('lite')) {
    return false
  }
  // Only show models with quota info
  if (!model?.quotaInfo) {
    return false
  }
  return true
}

/**
 * Parse API responses into a QuotaSnapshot
 */
export function parseQuotaSnapshot(
  codeAssistResponse: LoadCodeAssistResponse,
  modelsResponse: FetchAvailableModelsResponse,
  email?: string,
  quotaSummary?: RetrieveUserQuotaSummaryResponse
): QuotaSnapshot {
  debug('parser', 'Parsing quota snapshot')

  const promptCredits = parsePromptCredits(codeAssistResponse)
  const planType = codeAssistResponse.planInfo?.planType

  // Models is now an object keyed by model ID
  const modelsMap = modelsResponse?.models || {}
  const models: ModelQuotaInfo[] = []

  for (const [modelId, modelInfo] of Object.entries(modelsMap)) {
    if (shouldShowModel(modelId, modelInfo)) {
      models.push(parseModelInfo(modelId, modelInfo))
    }
  }

  // Sort by displayName
  models.sort((a, b) => a.label.localeCompare(b.label))

  debug('parser', `Parsed ${models.length} models`)

  const snapshot: QuotaSnapshot = {
    timestamp: new Date().toISOString(),
    method: 'google',
    email,
    planType,
    promptCredits,
    models
  }
  if (quotaSummary) {
    try {
      snapshot.quotaGroups = parseQuotaGroups(quotaSummary)
    } catch (err) {
      debug('parser', 'Could not parse quota groups', err)
    }
  }
  return snapshot
}
