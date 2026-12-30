/**
 * Local parser - converts Connect API response to QuotaSnapshot format
 */

import { debug } from '../core/logger.js'
import type { QuotaSnapshot, ModelQuotaInfo } from '../quota/types.js'
import { hasValidModelLabel, isAutocompleteOnly, modelFraction, promptCredits, timeUntilResetMs } from '../quota/values.js'

/**
 * Parse Connect API user status into QuotaSnapshot format
 */
export function parseLocalQuotaSnapshot(response: unknown): QuotaSnapshot {
  debug('local-parser', 'Raw response:', response)

  const data = response as Record<string, unknown>
  const userStatus = (data?.userStatus === undefined ? data : data.userStatus) as Record<string, unknown>
  if (typeof userStatus !== 'object' || userStatus === null || Array.isArray(userStatus)) {
    throw new Error('Invalid user status response')
  }
  if (data.isAuthenticated === false || userStatus.isAuthenticated === false) {
    throw new Error('Local user is not authenticated')
  }

  const snapshot: QuotaSnapshot = {
    timestamp: new Date().toISOString(),
    method: 'local',
    email: typeof userStatus.email === 'string' ? userStatus.email : undefined,
    models: []
  }

  const planStatus = userStatus.planStatus as Record<string, unknown> | undefined
  const planInfo = planStatus?.planInfo as Record<string, unknown> | undefined
  snapshot.promptCredits = promptCredits(planStatus?.availablePromptCredits, planInfo?.monthlyPromptCredits)

  const cascadeData = userStatus.cascadeModelConfigData as Record<string, unknown> | undefined
  const clientModelConfigs = cascadeData?.clientModelConfigs
  if (Array.isArray(clientModelConfigs)) {
    snapshot.models = clientModelConfigs
      .map(parseModelQuota)
      .filter(model => model !== undefined)
  }

  debug('local-parser', `Parsed ${snapshot.models.length} models`)
  return snapshot
}

function parseModelQuota(model: unknown): ModelQuotaInfo | undefined {
  if (!hasValidModelLabel(model)) return undefined

  const modelOrAlias = model.modelOrAlias as Record<string, unknown> | undefined
  const id = modelOrAlias?.model ?? model.modelId
  const modelId = typeof id === 'string' ? id : 'unknown'
  const label = model.label || model.displayName || modelId
  const quotaInfo = model.quotaInfo as Record<string, unknown> | undefined
  const resetTime = typeof quotaInfo?.resetTime === 'string' ? quotaInfo.resetTime : undefined
  const remainingPercentage = modelFraction(quotaInfo?.remainingFraction, resetTime)

  return {
    label,
    modelId,
    remainingPercentage,
    isExhausted: remainingPercentage === 0 || quotaInfo?.isExhausted === true || model.isExhausted === true,
    resetTime,
    timeUntilResetMs: timeUntilResetMs(resetTime),
    isAutocompleteOnly: isAutocompleteOnly(modelId, label)
  }
}
