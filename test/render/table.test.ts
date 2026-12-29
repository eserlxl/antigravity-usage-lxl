import { stripVTControlCharacters } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderAllQuotaTable, type AllAccountsQuotaResult } from '../../src/render/table.js'
import type { QuotaGroupSummaryInfo } from '../../src/quota/types.js'

function account(email: string, fractions: number[], quotaGroups?: QuotaGroupSummaryInfo[]): AllAccountsQuotaResult {
  return {
    email,
    isActive: false,
    status: 'success',
    snapshot: {
      method: 'google',
      timestamp: '2026-12-29T07:00:00Z',
      models: fractions.map((remainingPercentage, i) => ({
        label: `Model ${i}`, modelId: String(i), remainingPercentage, isExhausted: remainingPercentage === 0
      })),
      quotaGroups
    }
  }
}

function group(displayName: string, fiveHour: number, weekly: number): QuotaGroupSummaryInfo {
  return {
    displayName,
    buckets: [
      { bucketId: 'weekly', displayName: 'Weekly', window: 'weekly', remainingPercentage: weekly },
      { bucketId: '5h', displayName: 'Five hour', window: '5h', remainingPercentage: fiveHour }
    ]
  }
}

describe('renderAllQuotaTable', () => {
  const columns = process.stdout.columns

  afterEach(() => {
    process.stdout.columns = columns
    vi.restoreAllMocks()
  })

  function rows(results: AllAccountsQuotaResult[], width = 80) {
    process.stdout.columns = width
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
    renderAllQuotaTable(results)
    const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
    const lines = output.split('\n').filter(line => line.startsWith('│'))
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(width)
    return lines.map(line => line.slice(1, -1).split('│').map(cell => cell.trim()))
  }

  it.each([80, 100])('shows complete bars and independent group minima at %i columns', width => {
    const table = rows([
      account('low@example.com', [1], [group('Gemini', 80, 53), group('Claude', 20, 90)]),
      account('full@example.com', [], [group('Claude', 100, 100)])
    ], width)

    expect(table).toEqual([
      ['Account', 'Source', 'Credits', '5h Remaining', 'Weekly Remaining'],
      ['full@example.com', 'GOOGLE', '-', '██████████ 100%', '██████████ 100%'],
      ['low@example.com', 'GOOGLE', '-', '██░░░░░░░░ 20%', '█████░░░░░ 53%']
    ])
  })

  it('orders mixed snapshots by the displayed five-hour figure and keeps errors last', () => {
    const table = rows([
      { email: 'err@example.com', status: 'error', isActive: false, error: 'Offline' },
      { ...account('old@example.com', [1, 0.4]), status: 'cached', cacheAge: 90 },
      account('low@example.com', [1], [group('Claude', 30, 100)]),
      account('new@example.com', [0], [group('Gemini', 70, 0)])
    ], 100)

    expect(table.slice(1)).toEqual([
      ['new@example.com', 'GOOGLE', '-', '███████░░░ 70%', '░░░░░░░░░░ 0%'],
      ['old@example.com', 'Cached (1m)', '-', '████░░░░░░ 40%', '-'],
      ['low@example.com', 'GOOGLE', '-', '███░░░░░░░ 30%', '██████████ 100%'],
      ['err@example.com', '-', '-', 'Offline', '-']
    ])
  })

  it('shows a dash for a window missing from every group', () => {
    const weeklyOnly = { displayName: 'Gemini', buckets: [group('Gemini', 100, 50).buckets[0]] }
    expect(rows([account('a@example.com', [1], [weeklyOnly])])[1]).toEqual([
      'a@example.com', 'GOOGLE', '-', '-', '█████░░░░░ 50%'
    ])
  })

  it('rounds model minima to whole percentages before filling ten-character bars', () => {
    const table = rows([
      account('half@example.com', [1, 0.145]),
      account('tiny@example.com', [0.004]),
      account('empty@example.com', [0])
    ])

    expect(table.slice(1).map(row => row[3])).toEqual([
      '██░░░░░░░░ 15%', '░░░░░░░░░░ 1%', '░░░░░░░░░░ 0%'
    ])
  })

  it('honors explicit exhaustion even with a positive fraction', () => {
    const blocked = account('blocked@example.com', [0.5])
    blocked.snapshot!.models[0].isExhausted = true

    expect(rows([blocked])[1][3]).toBe('❌ EXHAUSTED')
  })

  it.each([-0.1, 1.1, NaN, Infinity])('still renders the other accounts for invalid fraction %s', fraction => {
    const table = rows([account('bad@example.com', [fraction]), account('good@example.com', [1])])

    expect(table.slice(1).map(row => row[3])).toEqual(expect.arrayContaining([
      '░░░░░░░░░░ N/A', '██████████ 100%'
    ]))
  })

  it('shows unknown values for invalid percentages and cache ages', () => {
    const table = rows([
      { ...account('old@example.com', [1.5]), status: 'cached', cacheAge: -1 },
      account('bad@example.com', [], [group('Test', -20, Infinity)])
    ], 100)

    expect(table.slice(1)).toEqual([
      ['old@example.com', 'Cached (?)', '-', '░░░░░░░░░░ N/A', '-'],
      ['bad@example.com', 'GOOGLE', '-', '░░░░░░░░░░ N/A', '░░░░░░░░░░ N/A']
    ])
  })

  it('handles more cached models and buckets than fit in a function argument list', () => {
    const models = account('models@example.com', [0.5])
    models.snapshot!.models = Array(200_000).fill(models.snapshot!.models[0])
    const largeGroup = group('Test', 80, 40)
    largeGroup.buckets = Array(200_000).fill(largeGroup.buckets[0])

    const table = rows([models, account('weekly@example.com', [], [largeGroup])], 100)
    expect(table[1][3]).toContain('50%')
    expect(table[2][4]).toContain('40%')
  })

  it('preserves the original header, model minimum and ordering without groups', () => {
    expect(rows([account('a@example.com', [0.6], []), account('b@example.com', [1, 0.2])])).toEqual([
      ['Account', 'Source', 'Credits', 'Quota Remaining'],
      ['b@example.com', 'GOOGLE', '-', '██░░░░░░░░ 20%'],
      ['a@example.com', 'GOOGLE', '-', '██████░░░░ 60%']
    ])
  })
})
