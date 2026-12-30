import { describe, it, expect } from 'vitest'
import { parseLocalQuotaSnapshot } from '../../src/local/local-parser.js'
import type { ConnectUserStatus } from '../../src/local/connect-client.js'

describe('local-parser', () => {
  describe('parseLocalQuotaSnapshot', () => {
    it('should parse valid user status', () => {
      const userStatus: ConnectUserStatus = {
        isAuthenticated: true,
        email: 'test@example.com',
        quota: {
          promptCredits: {
            used: 50,
            limit: 500,
            remaining: 450
          },
          models: [
            {
              modelId: 'gemini-2.0',
              label: 'Gemini 2.0',
              quota: {
                remainingPercentage: 0.8,
                remaining: 80,
                limit: 100,
                resetTime: '2026-01-15T12:00:00Z',
                timeUntilResetMs: 3600000
              },
              isExhausted: false
            }
          ]
        }
      }

      const snapshot = parseLocalQuotaSnapshot(userStatus)

      expect(snapshot.method).toBe('local')
      expect(snapshot.promptCredits).toEqual({
        available: 450,
        monthly: 500,
        usedPercentage: 0.1,
        remainingPercentage: 0.9
      })

      expect(snapshot.models).toHaveLength(1)
      expect(snapshot.models[0]).toEqual({
        modelId: 'gemini-2.0',
        label: 'Gemini 2.0',
        remainingPercentage: 0.8,
        isExhausted: false,
        resetTime: '2026-01-15T12:00:00Z',
        timeUntilResetMs: 3600000,
        isAutocompleteOnly: false
      })
    })

    it('should handle missing prompt credits', () => {
      const userStatus: ConnectUserStatus = {
        quota: {
          models: []
        }
      }

      const snapshot = parseLocalQuotaSnapshot(userStatus)
      expect(snapshot.promptCredits).toBeUndefined()
    })

    it('derives missing remaining credits from the limit and usage', () => {
      const snapshot = parseLocalQuotaSnapshot({ quota: { promptCredits: { limit: 100, used: 35 } } })

      expect(snapshot.promptCredits).toEqual({
        monthly: 100, available: 65, usedPercentage: 0.35, remainingPercentage: 0.65
      })
    })

    it('bounds model fractions and keeps both zero and explicitly exhausted models flagged', () => {
      const models = [
        { modelId: 'empty', quota: { remainingPercentage: 0 }, isExhausted: false },
        { modelId: 'negative', quota: { remainingPercentage: -0.1 } },
        { modelId: 'full', quota: { remainingPercentage: 1.1 } },
        { modelId: 'blocked', quota: { remainingPercentage: 0.145 }, isExhausted: true },
        { modelId: 'unknown', quota: { remainingPercentage: Infinity } }
      ]
      expect(parseLocalQuotaSnapshot({ quota: { models } }).models).toMatchObject([
        { label: 'empty', remainingPercentage: 0, isExhausted: true },
        { remainingPercentage: 0, isExhausted: true },
        { remainingPercentage: 1, isExhausted: false },
        { remainingPercentage: 0.145, isExhausted: true },
        { remainingPercentage: undefined, isExhausted: false }
      ])
    })

    it('skips invalid labels and checks the resolved label for autocomplete', () => {
      const status = { quota: { models: [
        null,
        { modelId: 'bad', label: 1 },
        { modelId: 'flash', displayName: 'Gemini 2.5 Flash' },
        { modelId: 'other', label: 'Other', displayName: 'Gemini 2.5 Flash' }
      ] } } as unknown as ConnectUserStatus

      expect(parseLocalQuotaSnapshot(status).models).toMatchObject([
        { label: 'Gemini 2.5 Flash', isAutocompleteOnly: true },
        { label: 'Other', isAutocompleteOnly: false }
      ])
    })

    it('should handle zero or negative limit prompt credits', () => {
      const userStatusZero: ConnectUserStatus = {
        quota: {
          promptCredits: {
            limit: 0,
            remaining: 0,
            used: 0
          }
        }
      }
      const userStatusNegative: ConnectUserStatus = {
        quota: {
          promptCredits: {
            limit: -200,
            remaining: 150,
            used: 0
          }
        }
      }

      expect(parseLocalQuotaSnapshot(userStatusZero).promptCredits).toBeUndefined()
      expect(parseLocalQuotaSnapshot(userStatusNegative).promptCredits).toBeUndefined()
    })

    it('parses 150 of 200 prompt credits correctly', () => {
      const userStatus: ConnectUserStatus = {
        quota: {
          promptCredits: {
            limit: 200,
            remaining: 150
          }
        }
      }
      const snapshot = parseLocalQuotaSnapshot(userStatus)
      expect(snapshot.promptCredits).toEqual({
        available: 150,
        monthly: 200,
        usedPercentage: 0.25,
        remainingPercentage: 0.75
      })
    })

    it('should fall back to alternative field names', () => {
      const userStatus: ConnectUserStatus = {
        quota: {
          models: [
            {
              modelId: 'test-model',
              displayName: 'Display Name', // Fallback for label
              isExhausted: true
            }
          ]
        }
      }

      const snapshot = parseLocalQuotaSnapshot(userStatus)
      expect(snapshot.models[0].label).toBe('Display Name')
      expect(snapshot.models[0].isExhausted).toBe(true)
    })
  })
})
