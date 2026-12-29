import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { probeForConnectAPI } from '../../src/local/port-prober.js'
import * as https from 'https'
import * as http from 'http'
import { EventEmitter } from 'events'

vi.mock('http')
vi.mock('https')

type MockPlan = {
  statusCode?: number
  error?: Error
  body?: string
  delay?: number
  interrupted?: 'error' | 'aborted' | 'close'
}

function applyModulePlan(module: { request: any }, plansByPort: Record<number, MockPlan>) {
  module.request.mockImplementation((options: any, callback: any) => {
    const req = new EventEmitter() as any
    req.end = vi.fn()
    req.write = vi.fn()
    const port = Number(options.port)
    const plan = plansByPort[port] || { error: new Error('Connection refused') }

    const timer = setTimeout(() => {
      if (plan.error) {
        req.emit('error', plan.error)
        return
      }

      const res = new EventEmitter() as any
      res.statusCode = plan.statusCode
      res.resume = vi.fn()
      callback(res)
      if (plan.body) {
        res.emit('data', Buffer.from(plan.body))
      }
      if (plan.interrupted) res.emit(plan.interrupted, new Error('Connection closed'))
      else res.emit('end')
    }, plan.delay ?? 0)

    req.destroy = vi.fn(() => {
      clearTimeout(timer)
      req.emit('error', new Error('Request destroyed'))
    })

    return req
  })
}

describe('port-prober', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('accepts HTTPS Connect endpoint on 200', async () => {
    applyModulePlan(https as any, { 42001: { statusCode: 200 } })
    applyModulePlan(http as any, { 42001: { error: new Error('unused') } })

    const result = await probeForConnectAPI([42001])

    expect(result).toEqual({
      baseUrl: 'https://127.0.0.1:42001',
      protocol: 'https',
      port: 42001,
      statusCode: 200
    })
  })

  it('accepts HTTPS Connect endpoint on 401 (auth required signal)', async () => {
    applyModulePlan(https as any, { 42002: { statusCode: 401 } })
    applyModulePlan(http as any, { 42002: { error: new Error('unused') } })

    const result = await probeForConnectAPI([42002])

    expect(result).toEqual({
      baseUrl: 'https://127.0.0.1:42002',
      protocol: 'https',
      port: 42002,
      statusCode: 401
    })
  })

  it('falls back to HTTP Connect endpoint when HTTPS probe fails', async () => {
    applyModulePlan(https as any, { 42003: { error: new Error('SSL error') } })
    applyModulePlan(http as any, { 42003: { statusCode: 200 } })

    const result = await probeForConnectAPI([42003])

    expect(result).toEqual({
      baseUrl: 'http://127.0.0.1:42003',
      protocol: 'http',
      port: 42003,
      statusCode: 200
    })
  })

  it('rejects HTTP mismatch response from HTTPS-only endpoint', async () => {
    applyModulePlan(https as any, { 42004: { error: new Error('SSL error') } })
    applyModulePlan(http as any, {
      42004: {
        statusCode: 200,
        body: 'Client sent an HTTP request to an HTTPS server.'
      }
    })

    const result = await probeForConnectAPI([42004])
    expect(result).toBeNull()
  })

  it('rejects a 404 without trying any RPC other than GetUserStatus', async () => {
    applyModulePlan(https as any, { 42005: { statusCode: 404 } })
    applyModulePlan(http as any, { 42005: { statusCode: 404 } })

    const result = await probeForConnectAPI([42005])
    expect(result).toBeNull()
    for (const { request } of [https, http]) {
      expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        path: '/exa.language_server_pb.LanguageServerService/GetUserStatus'
      }), expect.any(Function))
    }
  })

  it.each(['error', 'aborted', 'close'] as const)('settles interrupted HTTPS and HTTP responses on %s', async interrupted => {
    vi.useFakeTimers()
    const plan = { 42006: { statusCode: 200, body: '{', interrupted } }
    applyModulePlan(https, plan)
    applyModulePlan(http, plan)

    const finished = vi.fn()
    void probeForConnectAPI([42006], undefined, 50).then(finished)
    await vi.advanceTimersByTimeAsync(49)

    expect(http.request).toHaveBeenCalledOnce()
    expect(finished).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('returns the first 200 and closes slower HTTPS and HTTP probes without restarting them', async () => {
    vi.useFakeTimers()
    applyModulePlan(https, {
      3001: { statusCode: 200, delay: 400 },
      3002: { error: new Error('SSL error') },
      3003: { statusCode: 401 },
      3004: { statusCode: 200, delay: 10 }
    })
    applyModulePlan(http, { 3002: { statusCode: 200, delay: 300 } })

    const finished = vi.fn()
    void probeForConnectAPI([3001, 3002, 3003, 3004], 'token').then(finished)
    await vi.advanceTimersByTimeAsync(10)

    expect(finished).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ port: 3004, statusCode: 200 }))
    expect(vi.mocked(https.request).mock.results[0].value.destroy).toHaveBeenCalledOnce()
    expect(vi.mocked(http.request).mock.results[0].value.destroy).toHaveBeenCalledOnce()
    expect(http.request).toHaveBeenCalledOnce()
  })

  it('tries multiple ports and returns first valid Connect endpoint', async () => {
    applyModulePlan(https as any, {
      3001: { error: new Error('refused') },
      3002: { error: new Error('refused') },
      3003: { statusCode: 200 }
    })
    applyModulePlan(http as any, {
      3001: { statusCode: 404 },
      3002: { statusCode: 404 },
      3003: { error: new Error('unused') }
    })

    const result = await probeForConnectAPI([3001, 3002, 3003])

    expect(result).toEqual({
      baseUrl: 'https://127.0.0.1:3003',
      protocol: 'https',
      port: 3003,
      statusCode: 200
    })
  })

  it.each([[34827, 43197], [43197, 34827]])('prefers the port that accepts the token (%i, %i)', async (...ports) => {
    applyModulePlan(https as any, {})
    applyModulePlan(http as any, { 34827: { statusCode: 401 }, 43197: { statusCode: 200 } })

    const result = await probeForConnectAPI(ports, 'token')

    expect(result?.baseUrl).toBe('http://127.0.0.1:43197')
  })
})
