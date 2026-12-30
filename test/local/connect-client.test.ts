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
    const response = { cascadeModelConfigData: { clientModelConfigs: [{ label: 'Café' }] } }
    const body = Buffer.from(JSON.stringify(response))
    const split = body.indexOf('é') + 1
    mockResponse(body.subarray(0, split), body.subarray(split))

    await expect(client.getUserStatus()).resolves.toEqual(response)
  })

  it('returns the wrapped IDE response with an unauthenticated status', async () => {
    const response = { userStatus: { isAuthenticated: false } }
    mockResponse(Buffer.from(JSON.stringify(response)))

    await expect(client.getUserStatus()).resolves.toEqual(response)
  })
})
