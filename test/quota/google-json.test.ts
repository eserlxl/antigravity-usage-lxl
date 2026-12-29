import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadCache } from '../../src/accounts/index.js'
import { quotaCommand } from '../../src/commands/quota.js'
import type { LoadCodeAssistResponse } from '../../src/google/cloudcode.js'
import { saveTokens } from '../../src/google/storage.js'
import { resetTokenManager } from '../../src/google/token-manager.js'
import { detectAntigravityProcess } from '../../src/local/index.js'
import { fetchQuotaAgy } from '../../src/quota/agy.js'
import type { QuotaSnapshot } from '../../src/quota/types.js'
import fixture from '../fixtures/google-quota.json'

vi.mock('../../src/local/index.js', () => ({ detectAntigravityProcess: vi.fn(async () => null) }))
vi.mock('../../src/quota/agy.js')

const expectedModels = [
  { label: 'Claude Sonnet', remainingPercentage: 0, isExhausted: true, resetTime: '2028-04-02T16:00:00Z' },
  { label: 'Gemini 4 Flash', remainingPercentage: 0.375, isExhausted: false, resetTime: '2028-04-02T15:00:00Z' }
]

async function runJsonCommand(summary: Response, codeAssist: LoadCodeAssistResponse = fixture.loadCodeAssist) {
  const request = vi.fn<typeof fetch>()
    .mockRejectedValue(new Error('Unexpected request'))
    .mockResolvedValueOnce(Response.json(codeAssist))
    .mockResolvedValueOnce(Response.json(fixture.fetchAvailableModels))
    .mockResolvedValueOnce(summary)
  vi.stubGlobal('fetch', request)

  await quotaCommand({ json: true })

  const stdout = vi.mocked(console.log)
  expect(stdout).toHaveBeenCalledTimes(1)
  const snapshot: QuotaSnapshot = JSON.parse(stdout.mock.calls[0][0])
  return { snapshot, request }
}

describe('quota --json with a saved Google account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchQuotaAgy).mockRejectedValue(new Error('agy unavailable'))
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    saveTokens({
      email: 'quota@example.com',
      accessToken: 'test-access',
      refreshToken: 'test-refresh',
      expiresAt: Date.now() + 3_600_000
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetTokenManager()
  })

  it.each(['auto', 'agy'] as const)('does not cache an agy snapshot with -m %s', async method => {
    vi.mocked(fetchQuotaAgy).mockResolvedValueOnce({
      method: 'agy', timestamp: new Date().toISOString(), models: [],
      quotaGroups: [{ displayName: 'Gemini Models', buckets: [] }]
    })

    await quotaCommand({ json: true, method })

    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0]).method).toBe('agy')
    expect(fetch).not.toHaveBeenCalled()
    expect(loadCache('quota@example.com')).toBeNull()
  })

  it.each([
    { account: 'quota@example.com' }, { all: true },
    { account: 'quota@example.com', method: 'agy' }, { all: true, method: 'agy' }
  ] as const)('only uses Google for %j', async options => {
    await quotaCommand({ ...options, json: true })

    expect(detectAntigravityProcess).not.toHaveBeenCalled()
    expect(fetchQuotaAgy).not.toHaveBeenCalled()
    expect(loadCache('quota@example.com')?.method).toBe('google')
  })

  it('reports an agy failure only when explicitly selected and does not fall back', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })

    await expect(quotaCommand({ json: true, method: 'agy' })).rejects.toThrow('exit')

    expect(exit).toHaveBeenCalledWith(1)
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('agy usage --json'))
    expect(fetchQuotaAgy).toHaveBeenCalledOnce()
    expect(detectAntigravityProcess).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('adds group percentages alongside the existing model fractions', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { snapshot, request } = await runJsonCommand(Response.json(fixture.retrieveUserQuotaSummary))

    expect(stderr).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1internal:retrieveUserQuotaSummary$/),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ project: 'quota-fixture' }) })
    )
    expect(snapshot).toMatchObject({
      method: 'google',
      email: 'quota@example.com',
      planType: 'example',
      promptCredits: { monthly: 200, available: 150, remainingPercentage: 0.75, usedPercentage: 0.25 },
      models: expectedModels
    })
    expect(snapshot.quotaGroups).toMatchObject([
      {
        displayName: 'Gemini Models',
        description: 'Gemini Flash and Pro',
        buckets: [
          { bucketId: 'gemini-weekly', window: 'weekly', remainingPercentage: 43, resetTime: '2028-04-08T10:00:00Z' },
          { bucketId: 'gemini-5h', window: '5h', remainingPercentage: 100, resetTime: '2028-04-02T15:00:00Z' }
        ]
      },
      {
        displayName: 'Claude and GPT models',
        buckets: [{ displayName: 'Weekly Limit Remaining', description: 'Shared weekly quota', remainingPercentage: 0 }]
      }
    ])
  })

  it('prints the model snapshot when the summary request fails', async () => {
    const { snapshot } = await runJsonCommand(new Response(null, { status: 403 }))

    expect(snapshot).toMatchObject({ method: 'google', models: expectedModels })
    expect(snapshot).not.toHaveProperty('quotaGroups')
  })

  it('uses the consumer project when no project ID is available', async () => {
    const { snapshot, request } = await runJsonCommand(Response.json({ groups: [] }), {})

    expect(request).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1internal:retrieveUserQuotaSummary$/),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ project: 'aicode-consumers' }) })
    )
    expect(snapshot.quotaGroups).toEqual([])
  })
})
