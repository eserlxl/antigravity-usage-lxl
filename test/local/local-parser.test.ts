import { afterEach, describe, it, expect, vi } from 'vitest'
import { parseLocalQuotaSnapshot } from '../../src/local/local-parser.js'

describe('local-parser', () => {
  describe('parseLocalQuotaSnapshot', () => {
    afterEach(() => vi.useRealTimers())

    it('parses a wrapped IDE status', () => {
      vi.useFakeTimers({ now: Date.parse('2026-01-15T11:00:00Z'), toFake: ['Date'] })
      const resetTime = '2026-01-15T12:00:00Z'
      const response = {
        userStatus: {
          isAuthenticated: true,
          email: 'test@example.com',
          planStatus: {
            availablePromptCredits: 450,
            planInfo: { monthlyPromptCredits: 500 }
          },
          cascadeModelConfigData: {
            clientModelConfigs: [
              {
                modelOrAlias: { model: 'gemini-2.0' },
                modelId: 'alternate-id',
                label: 'Gemini 2.0',
                quotaInfo: { remainingFraction: 0.8, resetTime }
              },
              { label: 'Reset', quotaInfo: { resetTime } }
            ]
          }
        }
      }

      expect(parseLocalQuotaSnapshot(response)).toEqual({
        timestamp: '2026-01-15T11:00:00.000Z',
        method: 'local',
        email: 'test@example.com',
        promptCredits: {
          available: 450,
          monthly: 500,
          usedPercentage: 0.1,
          remainingPercentage: 0.9
        },
        models: [
          {
            modelId: 'gemini-2.0',
            label: 'Gemini 2.0',
            remainingPercentage: 0.8,
            isExhausted: false,
            resetTime,
            timeUntilResetMs: 3600000,
            isAutocompleteOnly: false
          },
          {
            modelId: 'unknown',
            label: 'Reset',
            remainingPercentage: 0,
            isExhausted: true,
            resetTime,
            timeUntilResetMs: 3600000,
            isAutocompleteOnly: false
          }
        ]
      })
    })

    it.each([[null], [[]], ['invalid'], [{ userStatus: null }]])('rejects an invalid IDE status %j', response => {
      expect(() => parseLocalQuotaSnapshot(response)).toThrow('Invalid user status response')
    })

    it.each([
      { isAuthenticated: false },
      { userStatus: { isAuthenticated: false } },
      { isAuthenticated: false, userStatus: {} }
    ])('rejects an unauthenticated IDE status %j', response => {
      expect(() => parseLocalQuotaSnapshot(response)).toThrow('Local user is not authenticated')
    })

    it.each([
      {},
      { planStatus: { planInfo: { monthlyPromptCredits: 100 } } },
      { planStatus: { availablePromptCredits: 65 } }
    ])('handles missing prompt credits in %j', response => {
      expect(parseLocalQuotaSnapshot(response).promptCredits).toBeUndefined()
    })

    it('bounds model fractions and keeps both zero and explicitly exhausted models flagged', () => {
      const clientModelConfigs = [
        { modelId: 'empty', quotaInfo: { remainingFraction: 0 }, isExhausted: false },
        { modelId: 'negative', quotaInfo: { remainingFraction: -0.1, isExhausted: false } },
        { modelId: 'full', displayName: 'Full', quotaInfo: { remainingFraction: 1.1 } },
        { modelId: 'blocked', quotaInfo: { remainingFraction: 0.145 }, isExhausted: true },
        { label: 'Blocked', quotaInfo: { remainingFraction: 0.5, isExhausted: true } },
        { modelId: 'limited', isExhausted: true },
        { modelId: 'invalid-fraction', quotaInfo: { remainingFraction: Infinity } }
      ]
      const response = { cascadeModelConfigData: { clientModelConfigs } }
      expect(parseLocalQuotaSnapshot(response).models).toMatchObject([
        { label: 'empty', remainingPercentage: 0, isExhausted: true },
        { remainingPercentage: 0, isExhausted: true },
        { label: 'Full', remainingPercentage: 1, isExhausted: false },
        { remainingPercentage: 0.145, isExhausted: true },
        { label: 'Blocked', remainingPercentage: 0.5, isExhausted: true },
        { label: 'limited', remainingPercentage: undefined, isExhausted: true },
        { remainingPercentage: undefined, isExhausted: false }
      ])
    })

    it('skips invalid labels and checks the model ID and resolved label for autocomplete', () => {
      const clientModelConfigs = [
        null, 'invalid', { label: false }, { displayName: 42 },
        { modelId: 'flash', displayName: 'Gemini 2.5 Flash' },
        { modelId: 'other', label: 'Other', displayName: 'Gemini 2.5 Flash' },
        { modelId: 'gemini-2.5-pro', label: 'Pro' }
      ]
      const response = { cascadeModelConfigData: { clientModelConfigs } }
      expect(parseLocalQuotaSnapshot(response).models).toMatchObject([
        { label: 'Gemini 2.5 Flash', isAutocompleteOnly: true },
        { label: 'Other', isAutocompleteOnly: false },
        { label: 'Pro', isAutocompleteOnly: true }
      ])
    })

    it.each([0, -200])('handles a monthly prompt credit limit of %i', monthlyPromptCredits => {
      const response = { planStatus: { availablePromptCredits: 0, planInfo: { monthlyPromptCredits } } }
      expect(parseLocalQuotaSnapshot(response).promptCredits).toBeUndefined()
    })

    it('parses 150 of 200 prompt credits correctly', () => {
      const response = { planStatus: { availablePromptCredits: 150, planInfo: { monthlyPromptCredits: 200 } } }
      expect(parseLocalQuotaSnapshot(response).promptCredits).toEqual({
        available: 150,
        monthly: 200,
        usedPercentage: 0.25,
        remainingPercentage: 0.75
      })
    })
  })
})
