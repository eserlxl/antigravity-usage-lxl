import { EventEmitter } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { debug, warn } from '../../src/core/logger.js'
import { fetchQuotaAgy } from '../../src/quota/agy.js'
import { fetchQuota } from '../../src/quota/service.js'
import * as localModule from '../../src/local/index.js'
import * as tokenManagerModule from '../../src/google/token-manager.js'
import * as cloudCodeModule from '../../src/google/cloudcode.js'
import fixture from '../fixtures/google-quota.json'

const request = vi.hoisted(() => vi.fn())
vi.mock('http', () => ({ default: { request } }))
vi.mock('https', () => ({ default: { request } }))
vi.mock(import('../../src/local/index.js'), async importOriginal => ({
  ...await importOriginal(),
  detectAntigravityProcess: vi.fn(),
  discoverPorts: vi.fn(),
  probeForConnectAPI: vi.fn()
}))
vi.mock('../../src/core/logger.js')
vi.mock('../../src/google/token-manager.js')
vi.mock('../../src/google/cloudcode.js')
vi.mock(import('../../src/quota/agy.js'), async importOriginal => {
  const { fetchQuotaAgy } = await importOriginal()
  return { fetchQuotaAgy: vi.fn(() => fetchQuotaAgy(500)) }
})

function fakeAgy(script: string) {
  writeFileSync(join(homedir(), 'agy'), `#!/bin/sh
[ "$#" -eq 2 ] && [ "$1" = usage ] && [ "$2" = --json ] || exit 2
if read -r line; then exit 3; fi
${script}
`, { mode: 0o755 })
}

function printUsage(groups: unknown, status = 'SUCCESS', name = 'usage') {
  return `echo '${JSON.stringify({ status, command: { name, data: { groups } } })}'`
}

function mockResponse(body: unknown, statusCode = 200) {
  const write = vi.fn()
  request.mockImplementationOnce((_, callback) => {
    const response = Object.assign(new EventEmitter(), { statusCode })
    callback(response)
    response.emit('data', JSON.stringify(body))
    response.emit('end')
    return Object.assign(new EventEmitter(), { write, end: vi.fn() })
  })
  return write
}

describe('quota service', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('PATH', homedir())
    
    // Default mocks with required methods
    vi.mocked(tokenManagerModule.getTokenManager).mockReturnValue({
      getEmail: vi.fn().mockReturnValue('test@example.com'),
      isLoggedIn: vi.fn().mockReturnValue(true),
      getValidAccessToken: vi.fn().mockResolvedValue('mock-token')
    } as any)
    vi.mocked(cloudCodeModule.CloudCodeClient).mockImplementation(function() {
      return {
        loadCodeAssist: vi.fn().mockResolvedValue({}),
        fetchAvailableModels: vi.fn().mockResolvedValue({}),
        retrieveUserQuotaSummary: vi.fn().mockResolvedValue({ groups: [] })
      } as any
    })

    vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue({
      pid: 123,
      commandLine: '',
      csrfToken: 'test-csrf'
    })
    vi.mocked(localModule.discoverPorts).mockResolvedValue([1234])
    vi.mocked(localModule.probeForConnectAPI).mockResolvedValue({
      baseUrl: 'http://localhost:1234',
      protocol: 'http',
      port: 1234
    })
    mockResponse({
      userStatus: {
        email: 'local@example.com',
        cascadeModelConfigData: {
          clientModelConfigs: [{ label: 'Gemini 4 Flash', quotaInfo: { remainingFraction: 0.375 } }]
        }
      }
    })
  })

  describe('fetchQuota', () => {
    it('should use google method when specified', async () => {
      const result = await fetchQuota('google')

      expect(cloudCodeModule.CloudCodeClient).toHaveBeenCalled()
      expect(localModule.detectAntigravityProcess).not.toHaveBeenCalled()
      expect(fetchQuotaAgy).not.toHaveBeenCalled()
      expect(result.method).toBe('google')
    })

    it.each(['google', 'auto'] as const)('uses the supplied manager for Google in %s mode', async method => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      vi.mocked(fetchQuotaAgy).mockRejectedValueOnce(new Error('agy unavailable'))
      const manager = new tokenManagerModule.TokenManager('other@example.com')
      vi.mocked(manager.getEmail).mockReturnValue('other@example.com')
      vi.mocked(manager.isLoggedIn).mockReturnValue(true)

      const result = await fetchQuota(method, manager)

      expect(tokenManagerModule.getTokenManager).not.toHaveBeenCalled()
      expect(cloudCodeModule.CloudCodeClient).toHaveBeenCalledWith(manager)
      expect(result).toMatchObject({ method: 'google', email: 'other@example.com' })
    })

    it('checks the supplied login before falling back to Google', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      vi.mocked(fetchQuotaAgy).mockRejectedValueOnce(new Error('agy unavailable'))
      const manager = new tokenManagerModule.TokenManager('other@example.com')
      vi.mocked(manager.isLoggedIn).mockReturnValue(false)

      await expect(fetchQuota('auto', manager)).rejects.toMatchObject({ name: 'NoAuthMethodAvailableError' })
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
    })

    it('adds the wrapped local summary using the same server and CSRF token', async () => {
      const write = mockResponse({ response: fixture.retrieveUserQuotaSummary })

      const result = await fetchQuota('local')

      expect(request.mock.calls[1][0]).toMatchObject({
        hostname: 'localhost',
        port: '1234',
        method: 'POST',
        path: '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
        headers: { 'X-Codeium-Csrf-Token': 'test-csrf' }
      })
      expect(write).toHaveBeenCalledWith('{"forceRefresh":true}')
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
      expect(result).toMatchObject({
        method: 'local',
        models: [{ remainingPercentage: 0.375 }],
        quotaGroups: [
          { buckets: [{ window: 'weekly', remainingPercentage: 43 }, { window: '5h', remainingPercentage: 100 }] },
          { buckets: [{ window: 'weekly', remainingPercentage: 0 }] }
        ]
      })
    })

    const group = fixture.retrieveUserQuotaSummary.groups[0]
    const invalidBucket = { ...group.buckets[0], resetTime: 'invalid' }
    it.each([
      [404, {}],
      [501, {}],
      [200, { groups: [] }],
      [200, { response: { groups: 'invalid' } }],
      [200, { response: { groups: [{ displayName: 'Models', buckets: [{}] }] } }],
      [200, { response: { groups: [group, { ...group, buckets: [invalidBucket] }] } }]
    ] as const)('keeps the local snapshot when the summary returns %i %j', async (status, body) => {
      mockResponse(body, status)

      const result = await fetchQuota()

      expect(result).toMatchObject({
        method: 'local',
        email: 'local@example.com',
        models: [{ label: 'Gemini 4 Flash', remainingPercentage: 0.375 }]
      })
      expect(result).not.toHaveProperty('quotaGroups')
      expect(debug).toHaveBeenCalledWith('service', 'Quota group summary unavailable', expect.any(Error))
      expect(fetchQuotaAgy).not.toHaveBeenCalled()
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
    })

    it('should default to auto (try local first)', async () => {
      mockResponse({ response: { groups: [] } })

      const result = await fetchQuota() // default is auto

      expect(localModule.detectAntigravityProcess).toHaveBeenCalled()
      expect(fetchQuotaAgy).not.toHaveBeenCalled()
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
      expect(result.method).toBe('local')
      expect(result.quotaGroups).toEqual([])
    })

    const weekly = {
      id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly',
      description: 'Shared weekly quota', remaining_fraction: 0.931176, reset_time: '2027-01-02T21:51:21Z'
    }
    const gemini = { name: 'Gemini Models', description: 'Models within this group: Gemini Neon', buckets: [weekly] }

    it('uses agy after local fails even without a Google login', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      vi.mocked(tokenManagerModule.getTokenManager().isLoggedIn).mockReturnValue(false)
      fakeAgy(printUsage([gemini, {
        name: 'Claude and GPT models',
        buckets: [{ id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', reset_time: '2026-12-29T12:02:27Z' }]
      }]))

      const result = await fetchQuota()

      expect(localModule.detectAntigravityProcess).toHaveBeenCalledBefore(vi.mocked(fetchQuotaAgy))
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
      expect(result).toEqual({
        method: 'agy', timestamp: expect.any(String), models: [],
        quotaGroups: [
          {
            displayName: 'Gemini Models', description: gemini.description,
            buckets: [{
              bucketId: 'gemini-weekly', displayName: weekly.name, window: 'weekly',
              description: weekly.description, remainingPercentage: 93, resetTime: weekly.reset_time
            }]
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [{
              bucketId: '3p-5h', displayName: 'Five Hour Limit Remaining', window: '5h',
              remainingPercentage: 0, resetTime: '2026-12-29T12:02:27Z'
            }]
          }
        ]
      })
    })

    it.each([
      ['missing executable', undefined],
      ['non-zero exit', `${printUsage([gemini])}\nexit 1`],
      ['bad JSON', 'echo invalid'],
      ['failed status', printUsage([gemini], 'ERROR')],
      ['wrong command', printUsage([gemini], 'SUCCESS', 'other')],
      ['wrong shape', printUsage('invalid')],
      ['empty groups', printUsage([])],
      ['invalid bucket', printUsage([{ ...gemini, buckets: [{ ...weekly, reset_time: 'invalid' }] }])]
    ])('falls back to Google after agy fails with %s', async (_, script) => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      if (script) fakeAgy(script)

      const result = await fetchQuota('auto')

      expect(localModule.detectAntigravityProcess).toHaveBeenCalledBefore(vi.mocked(fetchQuotaAgy))
      expect(cloudCodeModule.CloudCodeClient).toHaveBeenCalledAfter(vi.mocked(fetchQuotaAgy))
      expect(debug).toHaveBeenCalledWith('service', 'agy method failed', expect.any(Error))
      expect(result.method).toBe('google')
    })

    it('says why it had to use Google', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      fakeAgy("echo 'Error: Please sign in.' >&2\nexit 1")

      await fetchQuota()

      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/IDE: .*not running.*\n +agy: Error: Please sign in\.$/)
      )
    })

    it('kills a hung agy that ignores SIGTERM and falls back to Google', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      fakeAgy(`trap '' TERM
echo $$ > "$HOME/agy.pid"
exec /bin/sleep 3`)

      const result = await fetchQuota()

      const pid = Number(readFileSync(join(homedir(), 'agy.pid'), 'utf8'))
      expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }))
      expect(debug).toHaveBeenCalledWith('service', 'agy method failed', expect.objectContaining({ signal: 'SIGKILL' }))
      expect(result.method).toBe('google')
    })

    it('suggests all three methods if local and agy fail without a Google login', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue(null)
      vi.mocked(tokenManagerModule.getTokenManager().isLoggedIn).mockReturnValue(false)

      await expect(fetchQuota()).rejects.toMatchObject({
        name: 'NoAuthMethodAvailableError', message: expect.stringMatching(/IDE.*agy CLI.*antigravity-usage login/)
      })
      expect(fetchQuotaAgy).toHaveBeenCalledOnce()
      expect(cloudCodeModule.CloudCodeClient).not.toHaveBeenCalled()
    })

    it('should fallback to extension_server_port when discoverPorts returns empty', async () => {
      vi.mocked(localModule.detectAntigravityProcess).mockResolvedValue({
        pid: 123,
        extensionServerPort: 60479,
        commandLine: ''
      })
      vi.mocked(localModule.discoverPorts).mockResolvedValue([])
      vi.mocked(localModule.probeForConnectAPI).mockResolvedValue({
        baseUrl: 'https://127.0.0.1:60479',
        protocol: 'https',
        port: 60479
      })
      mockResponse({ response: { groups: [] } })

      const result = await fetchQuota('local')

      expect(localModule.probeForConnectAPI).toHaveBeenCalledWith([60479], undefined)
      expect(result.method).toBe('local')
    })
  })
})
