import { stripVTControlCharacters } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderAccountsTable, renderAllQuotaTable, type AllAccountsQuotaResult } from '../../src/render/table.js'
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

const columns = process.stdout.columns

afterEach(() => {
  process.stdout.columns = columns
  vi.restoreAllMocks()
})

it('keeps the active marker and short relative times visible in the accounts list', () => {
  process.stdout.columns = 80
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-29T07:00:00Z'))
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
  renderAccountsTable([
    { email: 'long-account-name@example.com', isActive: true, status: 'valid', lastUsed: '2026-12-28T07:00:00Z' },
    { email: 'recent@example.com', isActive: false, status: 'valid', lastUsed: '2026-12-29T06:59:59Z' }
  ])

  const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
  expect(output).toContain('[*] long-account')
  expect(output).toContain('1d ago')
  expect(output).toContain('<1m ago')
})

it.each([80, 100])('wraps complete account addresses at %i columns', width => {
  process.stdout.columns = width
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
  const emails = ['firstname.lastname.long@example-one.com', 'firstname.lastname.long@example-two.com']
  renderAccountsTable(emails.map((email, i) => ({
    email, isActive: i === 0, status: 'valid', lastUsed: null
  })))

  const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
  const lines = output.split('\n').filter(line => line.startsWith('│'))
  expect(lines.every(line => line.length <= (width === 80 ? 62 : 75))).toBe(true)
  const accounts = lines.slice(1).map(line => line.split('│')[1].trim()).join('')
  for (const email of emails) expect(accounts).toContain(email)
})

describe('renderAllQuotaTable', () => {
  function rows(results: AllAccountsQuotaResult[], width = 80, allModels = false) {
    process.stdout.columns = width
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
    renderAllQuotaTable(results, { allModels })
    const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
    const lines = output.split('\n').filter(line => line.startsWith('│'))
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(width)
    return lines.map(line => line.slice(1, -1).split('│').map(cell => cell.trim()))
  }

  it.each([80, 100])('wraps addresses and keeps quota and error details at %i columns', width => {
    process.stdout.columns = width
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
    const emails = ['firstname.lastname.long@example-one.com', 'firstname.lastname.long@example-two.com']
    renderAllQuotaTable([
      { ...account(emails[0], [], [group('Gemini', 80, 50)]), isActive: true },
      { email: emails[1], isActive: false, status: 'error', error: 'Connection failed' }
    ])

    const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
    const lines = output.split('\n').filter(line => line.startsWith('│'))
    expect(lines.every(line => line.length <= (width === 80 ? 80 : 100))).toBe(true)
    const accounts = lines.slice(1).map(line => line.split('│')[1].trim()).join('')
    for (const email of emails) expect(accounts).toContain(email)
    expect(output).toContain('████████░░ 80%')
    expect(output).toContain('█████░░░░░ 50%')
    expect(output).toContain('Connection failed')
  })

  it.each([80, 100])('shows complete bars and independent group minima at %i columns', width => {
    const gemini = group('Gemini', 80, 90)
    gemini.buckets.push(...group('Gemini', 95, 53).buckets)
    const claude = group('Claude', 70, 90)
    claude.buckets.push(...group('Claude', 20, 100).buckets)
    const table = rows([
      account('low@example.com', [1], [gemini, claude]),
      account('full@example.com', [], [group('Claude', 100, 100)])
    ], width)

    expect(table).toEqual([
      ['Account', 'Source', 'Credits', '5h Remaining', 'Weekly Remaining'],
      ['full@example.com', 'GOOGLE', '-', '██████████ 100%', '██████████ 100%'],
      ['low@example.com', 'GOOGLE', '-', '██░░░░░░░░ 20%', '█████░░░░░ 53%']
    ])
  })

  it.each([false, true])('filters autocomplete-only groups and keeps shared groups (allModels %s)', allModels => {
    const result = account('a@example.com', [1, 1, 1], [
      { ...group('Shared', 80, 50), description: 'Models: Model 0, Model 1' },
      { ...group('Autocomplete', 0, 10), description: 'Models: Model 2' }
    ])
    result.snapshot!.models[1].isAutocompleteOnly = true
    result.snapshot!.models[2].isAutocompleteOnly = true
    result.snapshot!.models[2].label = 'Model 2 (Fast)'

    expect(rows([result], 80, allModels)[1].slice(3)).toEqual(allModels
      ? ['░░░░░░░░░░ 0%', '█░░░░░░░░░ 10%']
      : ['████████░░ 80%', '█████░░░░░ 50%'])
  })

  it('keeps the active marker and cache age readable at 80 columns', () => {
    const table = rows([
      {
        ...account('long-account-name@example.com', [], [group('Gemini', 100, 100)]),
        status: 'cached', cacheAge: 48 * 3600, isActive: true
      },
      { ...account('old@example.com', [0.4]), status: 'cached', cacheAge: 59 }
    ])

    expect(table[1][0]).toMatch(/^\[\*\] long-account/)
    expect(table[1][1]).toBe('C 48h')
    expect(table.find(row => row[0] === 'old@example.com')?.[1]).toBe('C <1m')
  })

  it('lists why saved figures are shown for cached rows', () => {
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
    renderAllQuotaTable([
      { ...account('old@example.com', [0.4]), status: 'cached', cacheAge: 59, error: 'invalid_grant' },
      { ...account('fresh@example.com', [0.4]), status: 'cached', cacheAge: 5 }
    ], { allModels: false })
    const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))

    expect(output).toContain('Saved figures are shown for 1 account(s)')
    expect(output).toContain('old@example.com: invalid_grant')
    expect(output).not.toContain('fresh@example.com:')
  })

  it('orders mixed snapshots by the lower remaining figure and keeps errors last', () => {
    const table = rows([
      { email: 'err@example.com', status: 'error', isActive: false, error: 'Offline' },
      { ...account('old@example.com', [1, 0.4]), status: 'cached', cacheAge: 90 },
      account('low@example.com', [1], [group('Claude', 30, 100)]),
      account('new@example.com', [0], [group('Gemini', 70, 0)])
    ], 100)

    expect(table.slice(1)).toEqual([
      ['old@example.com', 'Cached (1m)', '-', '████░░░░░░ 40%', '-'],
      ['low@example.com', 'GOOGLE', '-', '███░░░░░░░ 30%', '██████████ 100%'],
      ['new@example.com', 'GOOGLE', '-', '███████░░░ 70%', '░░░░░░░░░░ 0%'],
      ['err@example.com', '-', '-', 'Offline', '-']
    ])
  })

  it('orders a weekly-only account by its weekly figure and places missing limits after zero', () => {
    const weeklyOnly = { displayName: 'Gemini', buckets: [group('Gemini', 0, 100).buckets[0]] }
    const noBuckets = { displayName: 'Gemini', buckets: [] }
    const table = rows([
      { email: 'err@example.com', status: 'error', isActive: false, error: 'Offline' },
      account('missing@example.com', [], [noBuckets]),
      account('zero@example.com', [], [group('Gemini', 0, 0)]),
      account('weekly@example.com', [], [weeklyOnly])
    ], 100)

    expect(table.slice(1)).toEqual([
      ['weekly@example.com', 'GOOGLE', '-', '-', '██████████ 100%'],
      ['zero@example.com', 'GOOGLE', '-', '░░░░░░░░░░ 0%', '░░░░░░░░░░ 0%'],
      ['missing@example.com', 'GOOGLE', '-', '-', '-'],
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

  it.each([undefined, 0.5])('counts an exhausted model after a full one as zero with fraction %s', fraction => {
    const blocked = account('blocked@example.com', [1, 0.5])
    blocked.snapshot!.models[1].isExhausted = true
    blocked.snapshot!.models[1].remainingPercentage = fraction

    expect(rows([blocked, account('low@example.com', [0.1])]).slice(1)).toEqual([
      ['low@example.com', 'GOOGLE', '-', '█░░░░░░░░░ 10%'],
      ['blocked@example.com', 'GOOGLE', '-', '░░░░░░░░░░ 0%']
    ])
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

  it('keeps the original header and sorts by the displayed model minimum without groups', () => {
    expect(rows([account('b@example.com', [1, 0.2]), account('a@example.com', [0.6], [])])).toEqual([
      ['Account', 'Source', 'Credits', 'Quota Remaining'],
      ['a@example.com', 'GOOGLE', '-', '██████░░░░ 60%'],
      ['b@example.com', 'GOOGLE', '-', '██░░░░░░░░ 20%']
    ])
  })
})
