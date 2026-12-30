import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ask } from '../../src/core/prompt.js'

describe('ask', () => {
  let input: PassThrough

  beforeEach(() => {
    input = new PassThrough()
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin)
    vi.spyOn(process, 'stdout', 'get').mockReturnValue(new PassThrough() as unknown as typeof process.stdout)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns undefined when input closes without a line', async () => {
    const answer = ask('Answer: ')
    input.end()
    await expect(answer).resolves.toBeUndefined()
  })

  it('returns the answer when a line is followed by EOF', async () => {
    const answer = ask('Answer: ')
    input.end('  yes  \n')
    await expect(answer).resolves.toBe('  yes  ')
  })
})
