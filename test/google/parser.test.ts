/**
 * Tests for quota parser
 */

import { describe, it, expect, vi } from 'vitest'
import { debug } from '../../src/core/logger.js'
import { parseQuotaGroups, parseQuotaSnapshot } from '../../src/google/parser.js'
import type { LoadCodeAssistResponse, FetchAvailableModelsResponse } from '../../src/google/cloudcode.js'
import fixture from '../fixtures/google-quota.json'

vi.mock('../../src/core/logger.js')

describe('parseQuotaGroups', () => {
  const group = fixture.retrieveUserQuotaSummary.groups[0]
  const hourly = { ...group.buckets[0], window: 'hourly' }

  it('skips unsupported windows and drops groups with no usable buckets', () => {
    const groups = parseQuotaGroups({ groups: [
      { displayName: 'Empty' },
      { displayName: 'Hourly', buckets: [hourly] },
      { ...group, buckets: [hourly, ...group.buckets] }
    ] })

    expect(groups.map(group => group.buckets.map(bucket => bucket.window))).toEqual([['weekly', '5h']])
    expect(debug).toHaveBeenCalledWith('parser', expect.stringContaining('hourly'))
  })

  it('still rejects malformed buckets with an unsupported window', () => {
    const buckets = [{ ...hourly, resetTime: 'invalid' }]
    expect(() => parseQuotaGroups({ groups: [{ ...group, buckets }] })).toThrow('Invalid quota bucket')
  })
})

describe('parseQuotaSnapshot', () => {
  it.each([
    [NaN, 100], [20, Infinity], [null, 100], [20, '100'], [1, Number.MIN_VALUE],
    [150, 0], [150, -200], [-10, 200]
  ])('omits invalid or zero/negative prompt credits (%s available, %s monthly)', (availablePromptCredits, monthlyPromptCredits) => {
    const response = { availablePromptCredits, planInfo: { monthlyPromptCredits } } as LoadCodeAssistResponse

    expect(parseQuotaSnapshot(response, {}).promptCredits).toBeUndefined()
  })

  it('parses 150 of 200 prompt credits correctly', () => {
    const response = { availablePromptCredits: 150, planInfo: { monthlyPromptCredits: 200 } } as LoadCodeAssistResponse
    const snapshot = parseQuotaSnapshot(response, {})

    expect(snapshot.promptCredits).toEqual({
      available: 150,
      monthly: 200,
      usedPercentage: 0.25,
      remainingPercentage: 0.75
    })
  })

  it.each(['null', '{"models":{"gemini":null}}'])('keeps credits for an empty model response %s', body => {
    const snapshot = parseQuotaSnapshot(fixture.loadCodeAssist, JSON.parse(body))

    expect(snapshot.promptCredits?.available).toBe(150)
  })

  it('clamps bucket percentages and rounds positive fractions to at least one percent', () => {
    const group = fixture.retrieveUserQuotaSummary.groups[0]
    const buckets = [-0.1, 0.004, 0.145, 1.1].map(remainingFraction => ({ ...group.buckets[0], remainingFraction }))
    const snapshot = parseQuotaSnapshot({}, {}, undefined, { groups: [{ ...group, buckets }] })

    expect(snapshot.quotaGroups?.[0].buckets.map(bucket => bucket.remainingPercentage)).toEqual([0, 1, 15, 100])
  })

  it.each([
    [-0.1, false, 0, true], [0, false, 0, true], [0.004, false, 0.004, false],
    [0.5, true, 0.5, true], [1.1, false, 1, false], [NaN, false, undefined, false]
  ] as const)('normalizes model fraction %s with exhaustion flag %s', (remainingFraction, isExhausted, value, exhausted) => {
    const models = { example: { quotaInfo: { remainingFraction, isExhausted } } }
    const snapshot = parseQuotaSnapshot({}, { models })

    expect(snapshot.models[0]).toMatchObject({ remainingPercentage: value, isExhausted: exhausted })
  })

  it('skips malformed models without losing groups and recognizes a label-only autocomplete model', () => {
    const quotaInfo = { remainingFraction: 0.5 }
    const response = { models: {
      missing: null,
      badLabel: { label: 42, displayName: 'Fallback', quotaInfo },
      badName: { displayName: {}, quotaInfo },
      flash: { label: 'Gemini 2.5 Flash', quotaInfo },
      named: { label: 'internal', displayName: 'Shown', quotaInfo }
    } } as unknown as FetchAvailableModelsResponse
    const snapshot = parseQuotaSnapshot({}, response, undefined, fixture.retrieveUserQuotaSummary)

    expect(snapshot.models).toMatchObject([
      { label: 'Gemini 2.5 Flash', isAutocompleteOnly: true },
      { label: 'Shown', isAutocompleteOnly: false }
    ])
    expect(snapshot.quotaGroups?.[0].buckets[0].remainingPercentage).toBe(43)
  })

  it('retains model data when the summary contains an invalid fraction', () => {
    const group = fixture.retrieveUserQuotaSummary.groups[0]
    const buckets = [{ ...group.buckets[0], remainingFraction: NaN }]
    const snapshot = parseQuotaSnapshot({}, fixture.fetchAvailableModels, undefined, { groups: [{ ...group, buckets }] })

    expect(snapshot.models).toHaveLength(2)
    expect(snapshot).not.toHaveProperty('quotaGroups')
  })

  it('should parse complete responses', () => {
    const codeAssistResponse: LoadCodeAssistResponse = {
      codeAssistEnabled: true,
      planInfo: {
        monthlyPromptCredits: 500,
        planType: 'premium'
      },
      availablePromptCredits: 450
    }

    // Models is now an object keyed by model ID
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'gemini-2.0-flash': {
          displayName: 'Gemini 2.0 Flash',
          model: 'MODEL_GEMINI_2_0_FLASH',
          quotaInfo: {
            remainingFraction: 0.85,
            resetTime: new Date(Date.now() + 3600000).toISOString(),
            isExhausted: false
          }
        },
        'claude-3.5-sonnet': {
          displayName: 'Claude 3.5 Sonnet',
          model: 'MODEL_CLAUDE_3_5_SONNET',
          quotaInfo: {
            remainingFraction: 0,
            isExhausted: true
          }
        }
      }
    }

    const snapshot = parseQuotaSnapshot(codeAssistResponse, modelsResponse)

    expect(snapshot.method).toBe('google')
    expect(snapshot.timestamp).toBeDefined()

    // Prompt credits
    expect(snapshot.promptCredits).toBeDefined()
    expect(snapshot.promptCredits?.available).toBe(450)
    expect(snapshot.promptCredits?.monthly).toBe(500)
    expect(snapshot.promptCredits?.remainingPercentage).toBe(0.9)
    expect(snapshot.promptCredits?.usedPercentage).toBe(0.1)

    // Models - sorted alphabetically
    expect(snapshot.models).toHaveLength(2)

    // Claude comes before Gemini alphabetically
    expect(snapshot.models[0].label).toBe('Claude 3.5 Sonnet')
    expect(snapshot.models[0].modelId).toBe('claude-3.5-sonnet')
    expect(snapshot.models[0].isExhausted).toBe(true)

    expect(snapshot.models[1].label).toBe('Gemini 2.0 Flash')
    expect(snapshot.models[1].modelId).toBe('gemini-2.0-flash')
    expect(snapshot.models[1].remainingPercentage).toBe(0.85)
    expect(snapshot.models[1].isExhausted).toBe(false)
    expect(snapshot.models[1].timeUntilResetMs).toBeGreaterThan(0)
  })

  it('should handle empty responses', () => {
    const codeAssistResponse: LoadCodeAssistResponse = {}
    const modelsResponse: FetchAvailableModelsResponse = {}

    const snapshot = parseQuotaSnapshot(codeAssistResponse, modelsResponse)

    expect(snapshot.method).toBe('google')
    expect(snapshot.promptCredits).toBeUndefined()
    expect(snapshot.models).toHaveLength(0)
  })

  it('should handle models without quota info (filtered out)', () => {
    const codeAssistResponse: LoadCodeAssistResponse = {
      availablePromptCredits: 100
      // Missing planInfo
    }

    // Model without quotaInfo should be filtered out
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'test-model': {
          displayName: 'Test Model'
          // Missing quotaInfo - will be filtered
        }
      }
    }

    const snapshot = parseQuotaSnapshot(codeAssistResponse, modelsResponse)

    expect(snapshot.promptCredits).toBeUndefined()
    // Model without quota info is filtered out
    expect(snapshot.models).toHaveLength(0)
  })

  it('should use model ID as label fallback', () => {
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'some-model-id': {
          // No displayName or label
          quotaInfo: {
            remainingFraction: 1
          }
        }
      }
    }

    const snapshot = parseQuotaSnapshot({}, modelsResponse)

    expect(snapshot.models[0].label).toBe('some-model-id')
  })

  it('should handle past reset times', () => {
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'test-model': {
          displayName: 'Test',
          quotaInfo: {
            remainingFraction: 0.5,
            resetTime: new Date(Date.now() - 1000).toISOString()  // Past time
          }
        }
      }
    }

    const snapshot = parseQuotaSnapshot({}, modelsResponse)

    expect(snapshot.models[0].timeUntilResetMs).toBeUndefined()
  })

  it('should filter out internal models', () => {
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'chat_12345': {
          displayName: 'Internal Chat',
          quotaInfo: { remainingFraction: 1 }
        },
        'tab_flash': {
          displayName: 'Tab Flash',
          quotaInfo: { remainingFraction: 1 }
        },
        'gemini-2.5-pro': {
          displayName: 'Gemini 2.5 Pro',
          quotaInfo: { remainingFraction: 0.8 }
        }
      }
    }

    const snapshot = parseQuotaSnapshot({}, modelsResponse)

    // Only gemini-2.5-pro should be included
    expect(snapshot.models.some(m => m.modelId === 'chat_12345')).toBe(false)
    expect(snapshot.models.some(m => m.modelId === 'tab_flash')).toBe(false)

    const gemini25 = snapshot.models.find(m => m.modelId === 'gemini-2.5-pro')
    expect(gemini25).toBeDefined()
    expect(gemini25?.isAutocompleteOnly).toBe(true)
  })

  it('should handle proto3 JSON omitted remainingFraction: 0 when resetTime exists', () => {
    const modelsResponse: FetchAvailableModelsResponse = {
      models: {
        'claude-opus-5-5-medium': {
          displayName: 'Claude Opus 5.5 (Medium)',
          quotaInfo: {
            // remainingFraction omitted by proto3 serialization
            resetTime: new Date(Date.now() + 7200000).toISOString()
          }
        }
      }
    }

    const snapshot = parseQuotaSnapshot({}, modelsResponse)
    const claude = snapshot.models.find(m => m.modelId === 'claude-opus-5-5-medium')
    expect(claude).toBeDefined()
    expect(claude?.remainingPercentage).toBe(0)
    expect(claude?.isExhausted).toBe(true)
  })
})
