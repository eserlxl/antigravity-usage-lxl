import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { ConnectClient } from '../../src/local/connect-client.js'

const request = vi.hoisted(() => vi.fn())
vi.mock('http', () => ({ default: { request } }))

function mockResponse(...chunks: Buffer[]) {
  request.mockImplementationOnce((_, callback) => {
    const response = Object.assign(new PassThrough(), { statusCode: 200 })
    callback(response)
    for (const chunk of chunks) response.write(chunk)
    response.end()
    return new PassThrough()
  })
}

describe('ConnectClient', () => {
  const client = new ConnectClient('http://localhost:1234')

  it('preserves a UTF-8 character split across response chunks', async () => {
    const body = Buffer.from(JSON.stringify({ cascadeModelConfigData: { clientModelConfigs: [{ label: 'Café' }] } }))
    const split = body.indexOf('é') + 1
    mockResponse(body.subarray(0, split), body.subarray(split))

    const status = await client.getUserStatus()
    expect(status.quota?.models?.[0].label).toBe('Café')
  })

  it('skips malformed models, resolves missing labels and bounds both fractions', async () => {
    const clientModelConfigs = [
      null, 'invalid', { label: false }, { displayName: 42 },
      { displayName: 'Full', quotaInfo: { remainingFraction: 1.1 } },
      { modelOrAlias: { model: 'empty' }, quotaInfo: { remainingFraction: -0.1, isExhausted: false } },
      { label: 'Blocked', quotaInfo: { remainingFraction: 0.5, isExhausted: true } },
      { modelId: 'limited', isExhausted: true },
      { label: 'Reset', quotaInfo: { resetTime: new Date(Date.now() + 60_000).toISOString() } }
    ]
    mockResponse(Buffer.from(JSON.stringify({ userStatus: { cascadeModelConfigData: { clientModelConfigs } } })))

    const status = await client.getUserStatus()
    expect(status.quota?.models).toMatchObject([
      { label: 'Full', quota: { remainingPercentage: 1, usedPercentage: 0 }, isExhausted: false },
      { label: 'empty', quota: { remainingPercentage: 0, usedPercentage: 1 }, isExhausted: true },
      { label: 'Blocked', quota: { remainingPercentage: 0.5 }, isExhausted: true },
      { label: 'limited', isExhausted: true },
      { label: 'Reset', quota: { remainingPercentage: 0, timeUntilResetMs: expect.any(Number) }, isExhausted: true }
    ])
  })
})
