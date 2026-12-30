import fs, { existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAccountManager, loadAccountCache, loadAccountMetadata, saveAccountMetadata, saveAccountTokens, saveCache,
  setActiveAccountEmail
} from '../../src/accounts/index.js'
import { quotaCommand } from '../../src/commands/quota.js'
import { getAccountDir, getGlobalConfigPath, getTokensPath } from '../../src/core/env.js'
import type { LoadCodeAssistResponse } from '../../src/google/cloudcode.js'
import { resetTokenManager } from '../../src/google/token-manager.js'
import { detectAntigravityProcesses } from '../../src/local/index.js'
import { fetchQuotaAgy } from '../../src/quota/agy.js'
import * as quotaService from '../../src/quota/service.js'
import type { QuotaSnapshot } from '../../src/quota/types.js'
import fixture from '../fixtures/google-quota.json'

vi.mock(import('node:fs'), async importOriginal => {
  const fs = await importOriginal()
  return {
    ...fs,
    readFileSync: vi.fn(fs.readFileSync) as typeof fs.readFileSync,
    writeFileSync: vi.fn(fs.writeFileSync),
    renameSync: vi.fn(fs.renameSync)
  }
})
vi.mock('../../src/local/index.js', () => ({ detectAntigravityProcesses: vi.fn(async () => []) }))
vi.mock('../../src/quota/agy.js')

const expectedModels = [
  {
    modelId: 'claude-sonnet', label: 'Claude Sonnet', remainingPercentage: 0,
    isExhausted: true, resetTime: '2028-04-02T16:00:00Z'
  },
  {
    modelId: 'gemini-4-flash', label: 'Gemini 4 Flash', remainingPercentage: 0.375,
    isExhausted: false, resetTime: '2028-04-02T15:00:00Z'
  }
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
  const exitCode = process.exitCode
  const email = 'quota@example.com'
  const other = 'other@example.com'
  const past = '2020-01-01T00:00:00.000Z'
  const tokens = {
    email, accessToken: `access-${email}`, refreshToken: 'test-refresh', expiresAt: Date.now() + 3_600_000
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchQuotaAgy).mockRejectedValue(new Error('agy unavailable'))
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      Response.json(url.endsWith(':fetchAvailableModels') ? fixture.fetchAvailableModels : {})
    ))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    saveAccountTokens(email, tokens)
    setActiveAccountEmail(email)
    saveAccountMetadata(email, { email, addedAt: past, lastUsed: past })
  })

  afterEach(() => {
    process.exitCode = exitCode
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetTokenManager()
  })

  it('keeps IDE quota of another account out of the cache and --all', async () => {
    vi.spyOn(quotaService, 'fetchQuota').mockResolvedValueOnce({
      method: 'local', email: other, timestamp: past, models: expectedModels, planType: 'IDE'
    })

    await quotaCommand({ json: true })

    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject({ method: 'local', email: other })
    expect(loadAccountCache(email)).toBeNull()
    expect(loadAccountCache(other)).toBeNull()
    expect(loadAccountMetadata(email)?.lastUsed).toBe(past)

    await quotaCommand({ all: true, json: true })
    expect(JSON.parse(vi.mocked(console.log).mock.calls[1][0])).toMatchObject([
      { email, isActive: true, status: 'success', snapshot: { method: 'google', email } }
    ])
  })

  it.each([
    { method: 'local' }, { method: 'agy' }, { method: 'google', email: other }
  ] as const)('ignores a cached %j even when Google fails', async data => {
    saveCache(email, { ...data, timestamp: past, models: expectedModels })
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }))

    await quotaCommand({ all: true, json: true })

    expect(fetch).toHaveBeenCalledOnce()
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject([{ email, status: 'error' }])
    expect(loadAccountMetadata(email)?.lastUsed).toBe(past)
  })

  it.each([{}, { email }])('uses Google cache with %j only without --refresh', async data => {
    const stdout = vi.mocked(console.log)
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const snapshot: QuotaSnapshot = { ...data, method: 'google', timestamp: past, models: expectedModels }
    saveCache(email, snapshot)

    await quotaCommand({ all: true, json: true })
    expect(fetch).not.toHaveBeenCalled()
    expect(stdout).toHaveBeenCalledOnce()
    expect(JSON.parse(stdout.mock.calls[0][0])).toMatchObject([{ email, status: 'cached', snapshot }])
    stdout.mockClear()

    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
    await quotaCommand({ all: true, json: true, refresh: true })

    expect(fetch).toHaveBeenCalledOnce()
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('Refreshing'))
    expect(stdout).toHaveBeenCalledOnce()
    expect(JSON.parse(stdout.mock.calls[0][0])).toEqual([{ email, isActive: true, status: 'error', error: 'offline' }])
    expect(process.exitCode).toBe(1)
    expect(loadAccountMetadata(email)?.lastUsed).toBe(past)
  })

  it('preserves the Google cache when a refresh returns no figures', async () => {
    const snapshot: QuotaSnapshot = { email, method: 'google', timestamp: past, models: expectedModels }
    saveCache(email, snapshot)
    vi.mocked(fetch).mockImplementation(async () => Response.json({}))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await quotaCommand({ all: true, json: true, refresh: true })

    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject([
      { email, status: 'error', error: expect.stringMatching(/no quota/i) }
    ])
    expect(loadAccountCache(email)?.data).toEqual(snapshot)
    expect(loadAccountMetadata(email)?.lastUsed).toBe(past)
  })

  it('keeps saved figures and warns on stderr when Google returns only credits after a fault', async () => {
    const saved: QuotaSnapshot = { email, method: 'google', timestamp: past, models: expectedModels }
    saveCache(email, saved)
    const stderr = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetch).mockImplementation(async url =>
      String(url).endsWith(':loadCodeAssist') ? Response.json(fixture.loadCodeAssist) : new Response(null, { status: 503 })
    )

    await quotaCommand({ all: true, json: true, refresh: true })

    expect(stderr).toHaveBeenCalledOnce()
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('Google returned only the prompt credits: Server error: 503'))
    expect(stderr.mock.calls[0][0]).not.toContain(email)
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject([
      { email, isActive: true, status: 'success', snapshot: { promptCredits: { available: 150, monthly: 200 }, models: [] } }
    ])
    expect(loadAccountCache(email)?.data).toEqual(saved)

    vi.mocked(console.log).mockClear()
    vi.mocked(fetch).mockClear()
    await quotaCommand({ all: true, json: true })

    expect(fetch).not.toHaveBeenCalled()
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject([
      { email, status: 'cached', snapshot: saved }
    ])
  })

  it('caches a credits-only account when no figures are saved', async () => {
    const stderr = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetch).mockImplementation(async url =>
      String(url).endsWith(':loadCodeAssist') ? Response.json(fixture.loadCodeAssist) : Response.json({})
    )

    await quotaCommand({ method: 'google', json: true })

    expect(stderr).not.toHaveBeenCalled()
    expect(loadAccountCache(email)?.data).toMatchObject({
      method: 'google', email, promptCredits: { available: 150, monthly: 200 }, models: []
    })
  })

  it('keeps the Google login and cache key together if another terminal switches accounts', async () => {
    saveAccountTokens(other, { ...tokens, email: other, accessToken: 'other-access' })
    const active = vi.spyOn(getAccountManager(), 'getActiveEmail').mockImplementationOnce(() => {
      setActiveAccountEmail(other)
      return email
    })

    await quotaCommand({ json: true })

    expect(active).toHaveBeenCalledOnce()
    expect(loadAccountCache(email)?.data).toMatchObject({ method: 'google', email })
    expect(loadAccountMetadata(email)?.lastUsed).not.toBe(past)
    expect(loadAccountCache(other)).toBeNull()
    expect(getAccountManager().getActiveEmail()).toBe(other)
  })

  it('uses the legacy login when there is no active account', async () => {
    setActiveAccountEmail(null)
    writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, email: undefined, accessToken: 'legacy-access' }))

    await quotaCommand({ json: true })

    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer legacy-access' })
    expect(loadAccountCache(email)).toBeNull()
  })

  it('keeps a concurrent refresh when saving the project and uses it for the remaining requests', async () => {
    const newer = { ...tokens, accessToken: 'new-access', refreshToken: 'rotated' }
    vi.mocked(fetch).mockImplementationOnce(async () => {
      saveAccountTokens(email, newer)
      return Response.json({ cloudaicompanionProject: 'project' })
    })

    await quotaCommand({ json: true })

    expect(getAccountManager().getTokens(email)).toEqual({ ...newer, projectId: 'project' })
    expect(vi.mocked(fetch).mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer new-access' })
  })

  it('shows Google quota when the project ID cannot be saved', async () => {
    const stderr = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    const path = join(getAccountDir(email), 'tokens.json')
    vi.mocked(writeFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: 'EACCES' })
    })
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(fixture.loadCodeAssist))
      .mockResolvedValueOnce(Response.json(fixture.fetchAvailableModels))
      .mockResolvedValueOnce(Response.json(fixture.retrieveUserQuotaSummary))
    process.exitCode = 0

    await quotaCommand({ method: 'google', json: true })

    expect(process.exitCode).toBe(0)
    expect(exit).not.toHaveBeenCalled()
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject({ method: 'google', models: expectedModels })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1internal:retrieveUserQuotaSummary$/),
      expect.objectContaining({ body: JSON.stringify({ project: 'quota-fixture' }) })
    )
    expect(stderr).toHaveBeenCalledOnce()
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('Could not save project ID: EACCES'))
    expect(stderr.mock.calls[0][0]).not.toContain(email)
    expect(stderr.mock.calls[0][0]).not.toContain(path)
  })

  it.runIf(process.platform === 'linux')('replaces the token file when saving the project', async () => {
    const path = join(getAccountDir(email), 'tokens.json')
    const original = statSync(path)
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(fixture.loadCodeAssist))

    await quotaCommand({ method: 'google', json: true })

    expect(statSync(path).ino).not.toBe(original.ino)
  })

  it.each([
    ['write', writeFileSync, 'ENOSPC'],
    ['rename', renameSync, 'EIO']
  ] as const)('keeps the original login and cleans up after a failed refresh %s', async (_, operation, code) => {
    saveAccountTokens(email, { ...tokens, expiresAt: 0 })
    const dir = getAccountDir(email)
    const path = join(dir, 'tokens.json')
    const original = readFileSync(path)
    const files = readdirSync(dir)
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ access_token: 'new-access', expires_in: 3600 }))
    vi.mocked(operation).mockImplementationOnce(() => { throw Object.assign(new Error(code), { code }) })

    await quotaCommand({ all: true, json: true })

    expect(fetch).toHaveBeenCalledOnce()
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject([{ error: code }])
    expect(readFileSync(path)).toEqual(original)
    expect(readdirSync(dir)).toEqual(files)
  })

  it.each(['account', 'legacy'])('does not restore a %s login unlinked just after reading it', async kind => {
    const path = kind === 'legacy' ? getTokensPath() : join(getAccountDir(email), 'tokens.json')
    if (kind === 'legacy') {
      setActiveAccountEmail(null)
      writeFileSync(path, JSON.stringify({ ...tokens, email: other }))
    }
    vi.mocked(fetch).mockImplementationOnce(async () => {
      vi.mocked(readFileSync).mockImplementationOnce((file, options) => {
        const content = fs.readFileSync(file, options)
        unlinkSync(path)
        return content
      })
      return Response.json(fixture.loadCodeAssist)
    })

    await quotaCommand({ method: 'google', json: true })

    expect(existsSync(path)).toBe(false)
  })

  it.each(['account', 'legacy'])('does not restore a removed %s login when Google returns a project', async kind => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (kind === 'legacy') {
      setActiveAccountEmail(null)
      writeFileSync(getTokensPath(), JSON.stringify({ ...tokens, email: other }))
    }
    vi.mocked(fetch).mockImplementationOnce(async () => {
      if (kind === 'legacy') unlinkSync(getTokensPath())
      else getAccountManager().removeAccount(email)
      return Response.json({ cloudaicompanionProject: 'project' })
    })

    await quotaCommand({ json: true })

    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0]).method).toBe('google')
    expect(existsSync(getAccountDir(kind === 'legacy' ? other : email))).toBe(false)
    expect(existsSync(getTokensPath())).toBe(false)
    expect(getAccountManager().getActiveEmail()).toBeNull()
  })

  it('rejects --account with --all before looking up accounts or fetching quota', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const lookup = vi.spyOn(getAccountManager(), 'hasAccount')
    vi.mocked(readFileSync).mockClear()

    await quotaCommand({ account: email, all: true, json: true })

    expect(process.exitCode).toBe(1)
    expect(lookup).not.toHaveBeenCalled()
    expect(readFileSync).not.toHaveBeenCalled()
    expect(console.log).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(detectAntigravityProcesses).not.toHaveBeenCalled()
    expect(fetchQuotaAgy).not.toHaveBeenCalled()
  })

  it('rejects an unknown --account before making a request', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })

    await expect(quotaCommand({ account: other, json: true })).rejects.toThrow('exit')

    expect(exit).toHaveBeenCalledWith(1)
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`Account '${other}' not found`))
    expect(console.log).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(detectAntigravityProcesses).not.toHaveBeenCalled()
    expect(fetchQuotaAgy).not.toHaveBeenCalled()
  })

  it.each([
    [email, 200], [email, 403], [null, 200], [null, 403]
  ] as const)('leaves config intact for --account with active %s and HTTP %i', async (activeAccount, status) => {
    saveAccountTokens(other, { ...tokens, email: other, accessToken: 'other-access' })
    saveAccountMetadata(other, { email: other, addedAt: past, lastUsed: past })
    const config = JSON.stringify({ activeAccount })
    writeFileSync(getGlobalConfigPath(), config)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(fixture.loadCodeAssist, { status }))

    const command = quotaCommand({ account: other, json: true })
    if (status === 200) {
      await command
      expect(loadAccountCache(other)?.data?.email).toBe(other)
      expect(loadAccountMetadata(other)?.lastUsed).not.toBe(past)
    } else {
      await expect(command).rejects.toThrow('exit')
      expect(console.log).not.toHaveBeenCalled()
      expect(loadAccountCache(other)).toBeNull()
      expect(loadAccountMetadata(other)?.lastUsed).toBe(past)
    }

    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer other-access' })
    expect(readFileSync(getGlobalConfigPath(), 'utf8')).toBe(config)
    expect(loadAccountMetadata(email)?.lastUsed).toBe(past)
    expect(loadAccountCache(email)).toBeNull()
  })

  it('queries --all four at a time and keeps account order when the first request finishes late', async () => {
    for (const address of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']) {
      saveAccountTokens(address, { ...tokens, email: address, accessToken: `access-${address}` })
    }
    const emails = getAccountManager().getAccountEmails()
    const config = '{"activeAccount":null}'
    writeFileSync(getGlobalConfigPath(), config)
    let started = 0
    let firstBatch = 0
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith(':fetchAvailableModels')) return Response.json(fixture.fetchAvailableModels)
      if (!url.endsWith(':loadCodeAssist')) return Response.json({ groups: [] })
      started++
      if (started === 1) {
        await new Promise<void>(resolve => setImmediate(resolve))
        firstBatch = started
      }
      return Response.json({ planInfo: { planType: new Headers(init.headers).get('Authorization') } })
    })

    await quotaCommand({ all: true, json: true })

    expect(firstBatch).toBe(4)
    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toMatchObject(emails.map(address => ({
      email: address, isActive: false, status: 'success',
      snapshot: { email: address, planType: `Bearer access-${address}` }
    })))
    expect(readFileSync(getGlobalConfigPath(), 'utf8')).toBe(config)
    expect(loadAccountMetadata(email)?.lastUsed).not.toBe(past)
  })

  it.each(['auto', 'agy'] as const)('does not cache an agy snapshot with -m %s', async method => {
    vi.mocked(fetchQuotaAgy).mockResolvedValueOnce({
      method: 'agy', timestamp: new Date().toISOString(), models: [],
      quotaGroups: [{ displayName: 'Gemini Models', buckets: [
        { bucketId: 'gemini-weekly', displayName: 'Weekly', window: 'weekly', remainingPercentage: 43 }
      ] }]
    })

    await quotaCommand({ json: true, method })

    expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0]).method).toBe('agy')
    expect(fetch).not.toHaveBeenCalled()
    expect(loadAccountCache('quota@example.com')).toBeNull()
  })

  it.each([
    { account: 'quota@example.com' }, { all: true },
    { account: 'quota@example.com', method: 'agy' }, { all: true, method: 'agy' }
  ] as const)('only uses Google for %j', async options => {
    await quotaCommand({ ...options, json: true })

    expect(detectAntigravityProcesses).not.toHaveBeenCalled()
    expect(fetchQuotaAgy).not.toHaveBeenCalled()
    expect(loadAccountCache('quota@example.com')?.data?.method).toBe('google')
  })

  it('reports an agy failure only when explicitly selected and does not fall back', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })

    await expect(quotaCommand({ json: true, method: 'agy' })).rejects.toThrow('exit')

    expect(exit).toHaveBeenCalledWith(1)
    expect(stderr).toHaveBeenCalledWith(expect.stringMatching(/agy usage --json.*agy unavailable/))
    expect(fetchQuotaAgy).toHaveBeenCalledOnce()
    expect(detectAntigravityProcesses).not.toHaveBeenCalled()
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

  it('shows Google group limits in both tables when descriptions do not name the models', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(fixture.loadCodeAssist))
      .mockResolvedValueOnce(Response.json(fixture.fetchAvailableModels))
      .mockResolvedValueOnce(Response.json(fixture.retrieveUserQuotaSummary))
    const stdout = vi.mocked(console.log)

    await quotaCommand({ method: 'google' })

    const output = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
    const rows = output.split('\n').filter(line => line.startsWith('│')).slice(1)
      .map(line => line.slice(1, -1).split('│').map(cell => cell.trim()))
    expect(rows.map(([label, fiveHour, , weekly]) => [label, fiveHour, weekly])).toEqual([
      ['Claude Sonnet', 'N/A', 'N/A'],
      ['Gemini 4 Flash', 'N/A', 'N/A'],
      ['Gemini Models', '🟢 100%', '🟠 43%'],
      ['Claude and GPT models', 'N/A', '❌ EXHAUSTED']
    ])
    stdout.mockClear()

    await quotaCommand({ all: true })

    const overview = stripVTControlCharacters(stdout.mock.calls.map(c => c[0]).join('\n'))
    expect(overview).toContain('██████████ 100%')
    expect(overview).toContain('░░░░░░░░░░ 0%')
  })

  it('prints the model snapshot when the summary request fails', async () => {
    const { snapshot } = await runJsonCommand(new Response(null, { status: 403 }), {})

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
