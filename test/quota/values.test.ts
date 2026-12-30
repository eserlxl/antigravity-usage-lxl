import { afterEach, describe, expect, it, vi } from 'vitest'
import { bucketPercentage, modelFraction, modelPercentage, promptCredits, timeUntilResetMs } from '../../src/quota/values.js'

describe('quota values', () => {
  it.each([null, '0.5', false, NaN, Infinity, -Infinity])('rejects invalid fraction %s', value => {
    expect(modelFraction(value, '2027-01-01T00:00:00Z')).toBeUndefined()
    expect(bucketPercentage(value)).toBeUndefined()
  })

  it('infers zero only for an omitted fraction with a reset', () => {
    expect(modelFraction(undefined)).toBeUndefined()
    expect(modelFraction(undefined, '2027-01-01T00:00:00Z')).toBe(0)
    expect(modelFraction(undefined, 'not-a-date')).toBeUndefined()
    expect(modelFraction(0.004)).toBe(0.004)
  })

  it.each([[-0.1, 0], [1.1, 1]])('clamps incoming %s but rejects it in a stored model', (value, clamped) => {
    expect(modelFraction(value)).toBe(clamped)
    expect(bucketPercentage(value)).toBe(clamped * 100)
    expect(modelPercentage(value)).toBeUndefined()
  })

  it.each([
    [0, 0], [Number.MIN_VALUE, 1], [0.004, 1], [0.14499999999999996, 14],
    [0.145, 15], [0.285, 29], [0.995, 100], [1, 100]
  ])('rounds %s to %i percent for both buckets and model displays', (fraction, percent) => {
    expect(bucketPercentage(fraction)).toBe(percent)
    expect(modelPercentage(fraction)).toBe(percent)
  })
})

describe('promptCredits', () => {
  it.each([
    [150, 0], [150, -200], [-10, 200], [NaN, 200], [150, NaN],
    ['150', 200], [150, '200'], [undefined, 200], [150, undefined]
  ])('omits prompt credits for invalid or non-positive values (%s available, %s monthly)', (available, monthly) => {
    expect(promptCredits(available, monthly)).toBeUndefined()
  })

  it('calculates valid prompt credits correctly', () => {
    expect(promptCredits(150, 200)).toEqual({
      available: 150,
      monthly: 200,
      usedPercentage: 0.25,
      remainingPercentage: 0.75
    })
  })
})

describe('timeUntilResetMs', () => {
  afterEach(() => vi.useRealTimers())

  it('returns milliseconds only for a valid future reset', () => {
    vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') })
    expect(timeUntilResetMs('2026-01-01T00:01:00Z')).toBe(60_000)
    expect(timeUntilResetMs('2026-01-01T00:00:00Z')).toBeUndefined()
    expect(timeUntilResetMs('2025-12-31T23:59:59Z')).toBeUndefined()
    expect(timeUntilResetMs('invalid')).toBeUndefined()
    expect(timeUntilResetMs()).toBeUndefined()
  })
})
