/**
 * Tests for quota formatting
 */

import { stripVTControlCharacters } from 'node:util'
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { printQuotaTable, printQuotaJson } from '../../src/quota/format.js'
import type { QuotaSnapshot } from '../../src/quota/types.js'

describe('printQuotaJson', () => {
  let consoleSpy: MockInstance<typeof console.log>

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { })
  })

  afterEach(() => {
    consoleSpy.mockRestore()
  })

  it('should output valid JSON', () => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      models: []
    }

    printQuotaJson(snapshot)

    expect(consoleSpy).toHaveBeenCalledOnce()
    const output = consoleSpy.mock.calls[0][0]
    const parsed = JSON.parse(output as string)
    expect(parsed.method).toBe('google')
  })

  it('should keep timeUntilResetMs in JSON output', () => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      models: [
        {
          label: 'Test Model',
          modelId: 'test-model',
          remainingPercentage: 0.5,
          isExhausted: false,
          resetTime: '2026-01-21T11:59:00.000Z',
          timeUntilResetMs: 604740000
        }
      ]
    }

    printQuotaJson(snapshot)

    expect(JSON.parse(consoleSpy.mock.calls[0][0] as string)).toEqual(snapshot)
  })
})

describe('printQuotaTable', () => {
  const originalColumns = process.stdout.columns
  const graphemes = new Intl.Segmenter()
  let consoleSpy: MockInstance<typeof console.log>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-29T07:00:00Z'))
    setColumns(undefined)
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => { })
  })

  afterEach(() => {
    setColumns(originalColumns)
    vi.useRealTimers()
    consoleSpy.mockRestore()
  })

  function setColumns(width: number | undefined) {
    ;(process.stdout as { columns?: number }).columns = width
  }

  function displayWidth(text: string): number {
    let width = 0
    for (const { segment } of graphemes.segment(stripVTControlCharacters(text))) {
      width += /\p{Extended_Pictographic}/u.test(segment) ? 2 : 1
    }
    return width
  }

  function tableLines() {
    const output = consoleSpy.mock.calls.map(c => c[0]).join('\n')
    return stripVTControlCharacters(output).split('\n')
      .filter(line => /^[┌│├└]/.test(line))
  }

  function joinedModels() {
    const rows: string[][] = []
    let current: string[] = []
    for (const line of tableLines()) {
      if (line.startsWith('│')) {
        current.push(line)
      } else if (current.length > 0) {
        rows.push(current)
        current = []
      }
    }
    return rows.slice(1).map(row =>
      row.map(line => line.split('│')[1].slice(1, -1)).join('').trimEnd())
  }

  function tableRows() {
    const output = consoleSpy.mock.calls.map(c => c[0]).join('\n')
    return stripVTControlCharacters(output).split('\n')
      .filter(line => line.startsWith('│'))
      .map(line => line.slice(1, -1).split('│').map(cell => cell.trim()))
  }

  function bucket(window: string, remainingPercentage: number, resetTime?: string) {
    return { bucketId: window, displayName: window, window, remainingPercentage, resetTime }
  }

  it('rounds model percentages without showing positive quota as zero', () => {
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [0.145, 0.004, 0, 1.1, -0.1, NaN].map((remainingPercentage, i) => ({
        label: `Model ${i}`, modelId: String(i), remainingPercentage, isExhausted: false
      }))
    })

    expect(tableRows().slice(1).map(row => row[1])).toEqual([
      '🔴 15%', '🔴 1%', '❌ EXHAUSTED', 'N/A', 'N/A', 'N/A'
    ])
  })

  it('prints prompt credits and keeps the original three columns without groups', () => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      promptCredits: {
        available: 450,
        monthly: 500,
        usedPercentage: 0.1,
        remainingPercentage: 0.9
      },
      models: [
        {
          label: 'Test Model',
          modelId: 'test-model',
          remainingPercentage: 0.85,
          isExhausted: false,
          resetTime: '2026-12-29T08:00:00Z',
          timeUntilResetMs: 3600000
        },
        {
          label: 'Soon', modelId: 'soon', remainingPercentage: 0.1, isExhausted: false,
          resetTime: '2026-12-29T07:00:00.001Z', timeUntilResetMs: 1
        }
      ]
    }

    printQuotaTable(snapshot)

    expect(consoleSpy).toHaveBeenCalledWith('📊 Antigravity Quota Status (via GOOGLE)')
    expect(consoleSpy).toHaveBeenCalledWith('   Prompt credits: 450 / 500')
    expect(tableRows()).toEqual([
      ['Model', 'Remaining', 'Resets In'],
      ['Test Model', '🟢 85%', '1h 0m'],
      ['Soon', '🔴 10%', '<1m']
    ])
  })

  it('formats model and group reset times the same way from resetTime', () => {
    const cases: Array<[string | undefined, number | undefined, string]> = [
      ['2027-01-05T06:59:00Z', 1, '6d 23h'],
      ['2026-12-30T07:00:00Z', 3_600_000, '1d 0h'],
      ['2026-12-30T06:59:59Z', undefined, '23h 59m'],
      ['2026-12-29T07:01:00Z', undefined, '1m'],
      ['2026-12-29T07:00:59Z', 3_600_000, '<1m'],
      ['2026-12-29T07:00:00Z', 3_600_000, 'N/A'],
      ['2026-12-29T06:59:59Z', 3_600_000, 'N/A'],
      [undefined, 3_600_000, 'N/A']
    ]

    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: cases.map(([resetTime, timeUntilResetMs], i) => ({
        label: `Model ${i}`, modelId: String(i), remainingPercentage: 0.5, isExhausted: false, resetTime, timeUntilResetMs
      }))
    })
    const modelResets = tableRows().slice(1).map(row => row[2])
    consoleSpy.mockClear()

    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [],
      quotaGroups: cases.map(([resetTime], i) => ({
        displayName: `Group ${i}`, buckets: [bucket('weekly', 50, resetTime)]
      }))
    })
    const groupResets = tableRows().slice(1).map(row => row[4])

    expect(modelResets).toEqual(cases.map(([, , expected]) => expected))
    expect(groupResets).toEqual(modelResets)
  })

  it('uses both shared limits for variants and exact names with parentheses', () => {
    printQuotaTable({
      timestamp: '2026-12-29T06:45:00Z',
      method: 'local',
      models: ['Claude Opus 5.5 (High)', 'Orchestrator (Neon)', 'Gemini Neon (High)'].map(label => ({
        label, modelId: label, remainingPercentage: 1, isExhausted: false, resetTime: '2026-12-29T12:00:00Z'
      })),
      quotaGroups: [
        {
          displayName: 'Claude and GPT models',
          description: 'Models within this group: Claude Sonnet 5.5, Claude Opus 5.5',
          buckets: [bucket('weekly', 53, '2027-01-02T19:43:52Z'), bucket('5h', 94, '2026-12-29T07:18:28Z')]
        },
        {
          displayName: 'Gemini Models',
          description: 'Models within this group: Gemini Neon, Orchestrator (Neon)',
          buckets: [bucket('5h', 34, '2026-12-29T09:30:00Z'), bucket('weekly', 0, '2026-12-30T07:00:00Z')]
        }
      ]
    })

    expect(tableRows()).toEqual([
      ['Model', '5h Remaining', '5h Resets In', 'Weekly Remaining', 'Weekly Resets In'],
      ['Claude Opus 5.5 (High)', '🟢 94%', '18m', '🟡 53%', '4d 12h'],
      ['Orchestrator (Neon)', '🟠 34%', '2h 30m', '❌ EXHAUSTED', '1d 0h'],
      ['Gemini Neon (High)', '🟠 34%', '2h 30m', '❌ EXHAUSTED', '1d 0h']
    ])
  })

  it('uses the lowest bucket and its own reset time for each window', () => {
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [{ label: 'Carbon', modelId: 'carbon', remainingPercentage: 1, isExhausted: false }],
      quotaGroups: [{
        displayName: 'Shared',
        description: 'Carbon, Neon',
        buckets: [
          bucket('5h', 95, '2026-12-29T08:00:00Z'), bucket('5h', 20, '2026-12-29T07:00:59Z'),
          bucket('weekly', 90, '2026-12-30T07:00:00Z'), bucket('weekly', 40, '2026-12-31T09:00:00Z'),
          bucket('5h', 70), bucket('weekly', 80)
        ]
      }]
    })

    expect(tableRows().slice(1)).toEqual([['Carbon', '🔴 20%', '<1m', '🟠 40%', '2d 2h']])
  })

  it.each([false, true])('shows the later known reset for equal limits (reversed %s)', reversed => {
    const buckets = [
      bucket('5h', 0, '2026-12-29T08:00:00Z'), bucket('5h', 0, '2026-12-29T11:00:00Z'),
      bucket('weekly', 0), bucket('weekly', 0, '2026-12-30T07:00:00Z')
    ]
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [],
      quotaGroups: [{ displayName: 'Shared', buckets: reversed ? buckets.reverse() : buckets }]
    })

    expect(tableRows().slice(1)).toEqual([['Shared', '❌ EXHAUSTED', '4h 0m', '❌ EXHAUSTED', '1d 0h']])
  })

  it('combines all groups of a model and hides those that only hidden models use', () => {
    const group = (displayName: string, description: string, ...buckets: ReturnType<typeof bucket>[]) =>
      ({ displayName, description, buckets })
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [
        { label: 'Flash', modelId: 'flash', isExhausted: false, isAutocompleteOnly: true },
        { label: 'Neon', modelId: 'neon', isExhausted: false }
      ],
      quotaGroups: [
        group('A', 'Models: Flash', bucket('5h', 0)), group('B', 'Models: Flash', bucket('weekly', 20)),
        group('C', 'Models: Neon', bucket('5h', 90)), group('D', 'Models: Neon', bucket('weekly', 60))
      ]
    })

    expect(tableRows().slice(1)).toEqual([['Neon', '🟢 90%', 'N/A', '🟡 60%', 'N/A']])
  })

  it('leaves missing windows unknown and never uses model figures for unmatched versions', () => {
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [
        {
          label: 'Claude Opus 5.5 (High)', modelId: 'opus', remainingPercentage: 0.8, isExhausted: false,
          resetTime: '2026-12-29T08:15:00Z', timeUntilResetMs: 1000
        },
        { label: 'Claude Opus 5 Preview', modelId: 'preview', remainingPercentage: 0.6, isExhausted: false },
        {
          label: 'Carbon', modelId: 'carbon', remainingPercentage: 1, isExhausted: false,
          resetTime: '2026-12-29T07:01:00Z', timeUntilResetMs: 60000
        },
        { label: 'Hidden', modelId: 'hidden', isExhausted: false, isAutocompleteOnly: true }
      ],
      quotaGroups: [
        { displayName: 'Older Claude', description: 'Models: Claude Opus 5', buckets: [bucket('5h', 0)] },
        { displayName: 'Gemini', description: 'Models: Carbon', buckets: [bucket('weekly', 75)] },
        { displayName: 'Autocomplete', description: 'Models: Hidden', buckets: [bucket('weekly', 99)] }
      ]
    })

    expect(tableRows().slice(1)).toEqual([
      ['Claude Opus 5.5 (High)', 'N/A', 'N/A', 'N/A', 'N/A'],
      ['Claude Opus 5 Preview', 'N/A', 'N/A', 'N/A', 'N/A'],
      ['Carbon', 'N/A', 'N/A', '🟢 75%', 'N/A'],
      ['Older Claude', '❌ EXHAUSTED', 'N/A', 'N/A', 'N/A']
    ])
  })

  it('shows groups even if there are no models and ignores past reset times', () => {
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [],
      quotaGroups: [
        { displayName: 'Gemini Models', buckets: [bucket('weekly', 1, '2026-12-29T06:00:00Z')] }
      ]
    })

    expect(tableRows().slice(1)).toEqual([['Gemini Models', 'N/A', 'N/A', '🔴 1%', 'N/A']])
  })

  it.each([undefined, 0.5])('honors explicit exhaustion with fraction %s', remainingPercentage => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      models: [
        {
          label: 'Exhausted Model',
          modelId: 'exhausted',
          remainingPercentage,
          isExhausted: true
        }
      ]
    }

    printQuotaTable(snapshot)

    const allOutput = consoleSpy.mock.calls.map(c => c[0]).join('\n')
    expect(allOutput).toContain('EXHAUSTED')
  })

  it('should filter autocomplete models by default', () => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      models: [
        {
          label: 'Coding Model',
          modelId: 'coding',
          isExhausted: false,
          isAutocompleteOnly: false
        },
        {
          label: 'Autocomplete Model',
          modelId: 'gemini-2.5-flash',
          isExhausted: false,
          isAutocompleteOnly: true
        }
      ]
    }

    printQuotaTable(snapshot)

    const allOutput = consoleSpy.mock.calls.map(c => c[0]).join('\n')
    expect(allOutput).toContain('Coding Model')
    expect(allOutput).not.toContain('Autocomplete Model')
    // The tip is shown when visibleModels.length is 0 but there ARE autocomplete models.
    // In this test, visibleModels.length is 1 (Coding Model).
  })

  it.each([false, true])('shows autocomplete models with allModels enabled (grouped %s)', grouped => {
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-01-14T12:00:00.000Z',
      method: 'google',
      models: [
        {
          label: 'Autocomplete Model',
          modelId: 'gemini-2.5-flash',
          isExhausted: false,
          isAutocompleteOnly: true
        }
      ],
      quotaGroups: grouped ? [
        { displayName: 'Autocomplete', description: 'Models: Autocomplete Model', buckets: [bucket('5h', 50)] }
      ] : []
    }

    printQuotaTable(snapshot, { allModels: true })

    expect(tableRows().slice(1)).toEqual(grouped
      ? [['Autocomplete Model', '🟡 50%', 'N/A', 'N/A', 'N/A']]
      : [['Autocomplete Model', 'N/A', 'N/A']])
  })

  it.each([80, 99])('fits the grouped table into %i columns with complete model names', width => {
    setColumns(width)
    const labels = [
      'Claude Opus 5.5 (High)',
      'Claude Sonnet 4.6 (Thinking)',
      'Gemini 2.5 Pro Preview (Experimental)',
      'Gemini 2.5 Pro Experimental Long Model Name'
    ]
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'local',
      models: labels.map(label => ({ label, modelId: label, remainingPercentage: 1, isExhausted: false })),
      quotaGroups: [
        {
          displayName: 'Claude',
          description: `Models: ${labels[0]}, ${labels[1]}`,
          buckets: [
            bucket('5h', 0, '2026-12-30T06:59:59Z'),
            bucket('weekly', 0, '2027-01-05T06:59:00Z')
          ]
        },
        {
          displayName: 'Gemini',
          description: `Models: ${labels[2]}, ${labels[3]}`,
          buckets: [
            bucket('5h', 100, '2026-12-29T07:18:28Z'),
            bucket('weekly', 53, '2027-01-02T19:43:52Z')
          ]
        }
      ]
    })

    const lines = tableLines()
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(displayWidth(line)).toBeLessThanOrEqual(width)
    expect(tableRows()[0]).toEqual(['Model', '5h Left', 'Resets In', 'Week Left', 'Resets In'])
    expect(joinedModels()).toEqual(labels)
    expect(tableRows().some(row => row[1] === '❌ EXHAUSTED' && row[3] === '❌ EXHAUSTED')).toBe(true)
  })

  it('keeps the wide grouped table at 100 columns and when stdout is not a terminal', () => {
    const labels = ['Claude Opus 5.5 (High)', 'Claude Sonnet 4.6 (Thinking)']
    const snapshot: QuotaSnapshot = {
      timestamp: '2026-12-29T07:00:00Z',
      method: 'local',
      models: labels.map(label => ({ label, modelId: label, remainingPercentage: 1, isExhausted: false })),
      quotaGroups: [{
        displayName: 'Claude',
        description: `Models: ${labels.join(', ')}`,
        buckets: [
          bucket('5h', 0, '2026-12-30T06:59:59Z'),
          bucket('weekly', 0, '2027-01-05T06:59:00Z')
        ]
      }]
    }

    const outputs = ([100, undefined] as const).map(width => {
      consoleSpy.mockClear()
      setColumns(width)
      printQuotaTable(snapshot)

      const lines = tableLines()
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(displayWidth(line)).toBeLessThanOrEqual(100)
      expect(tableRows()[0]).toEqual(['Model', '5h Remaining', '5h Resets In', 'Weekly Remaining', 'Weekly Resets In'])
      expect(joinedModels()).toEqual(labels)
      expect(tableRows()).toHaveLength(labels.length + 1)
      return consoleSpy.mock.calls.map(c => c[0]).join('\n')
    })

    expect(outputs[0]).toBe(outputs[1])
  })

  it('keeps the model column at least 12 cells wide and leaves ungrouped tables unchanged', () => {
    const label = 'Claude Sonnet 4.6 (Thinking)'
    setColumns(50)
    printQuotaTable({
      timestamp: '2026-12-29T07:00:00Z',
      method: 'local',
      models: [{ label, modelId: label, remainingPercentage: 1, isExhausted: false }],
      quotaGroups: [{
        displayName: 'Claude',
        description: `Models: ${label}`,
        buckets: [bucket('5h', 0), bucket('weekly', 100)]
      }]
    })
    for (const line of tableLines()) expect(displayWidth(line)).toBe(68)
    expect(joinedModels()).toEqual([label])

    const ungrouped: QuotaSnapshot = {
      timestamp: '2026-12-29T07:00:00Z',
      method: 'google',
      models: [{ label, modelId: label, remainingPercentage: 0.5, isExhausted: false }]
    }
    consoleSpy.mockClear()
    setColumns(80)
    printQuotaTable(ungrouped)
    const at80 = consoleSpy.mock.calls.map(c => c[0]).join('\n')

    consoleSpy.mockClear()
    setColumns(undefined)
    printQuotaTable(ungrouped)
    const piped = consoleSpy.mock.calls.map(c => c[0]).join('\n')

    expect(at80).toBe(piped)
  })
})
