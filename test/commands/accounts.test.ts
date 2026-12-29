import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAccountManager } from '../../src/accounts/index.js'
import { removeAccountCommand } from '../../src/commands/accounts.js'
import { getGlobalConfigPath } from '../../src/core/env.js'

const question = vi.fn()
const close = vi.fn()
vi.mock('node:readline/promises', () => ({
  createInterface: vi.fn(() => ({ question, close }))
}))

describe('accounts remove', () => {
  const argv = process.argv
  const exitCode = process.exitCode
  const isTTY = process.stdin.isTTY
  const email = 'remove@example.com'
  const other = 'keep@example.com'
  const tokens = { accessToken: 'test', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }
  const manager = getAccountManager()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    process.stdin.isTTY = true
    manager.addAccount({ ...tokens, email: other }, other)
    manager.addAccount({ ...tokens, email }, email)
  })

  afterEach(() => {
    process.stdin.isTTY = isTTY
    process.exitCode = exitCode
    process.argv = argv
    vi.restoreAllMocks()
    expect(manager.getTokens(other)).toEqual({ ...tokens, email: other })
  })

  it.each(['', 'n', 'yes please', new Error('Aborted with Ctrl+C')])('keeps the account and config for %s', async answer => {
    const config = readFileSync(getGlobalConfigPath())
    question.mockImplementationOnce(async () => {
      if (answer instanceof Error) throw answer
      return answer
    })

    await removeAccountCommand(email, {})

    expect(question).toHaveBeenCalledWith(expect.stringContaining(email))
    expect(question).toHaveBeenCalledWith(expect.stringContaining('[y/N]'))
    expect(close).toHaveBeenCalledOnce()
    expect(process.exitCode).toBe(1)
    expect(manager.getTokens(email)).toEqual({ ...tokens, email })
    expect(readFileSync(getGlobalConfigPath())).toEqual(config)
  })

  it.each(['y', 'yes', ' YES '])('removes only the selected account after %j', async answer => {
    question.mockResolvedValueOnce(answer)

    await removeAccountCommand(email, {})

    expect(question).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(manager.hasAccount(email)).toBe(false)
    expect(manager.getActiveEmail()).toBe(other)
    expect(process.exitCode).toBe(exitCode)
  })

  it('refuses non-terminal input and suggests --force', async () => {
    process.stdin.isTTY = false
    const config = readFileSync(getGlobalConfigPath())

    await removeAccountCommand(email, {})

    expect(createInterface).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--force'))
    expect(process.exitCode).toBe(1)
    expect(manager.getTokens(email)).toEqual({ ...tokens, email })
    expect(readFileSync(getGlobalConfigPath())).toEqual(config)
  })

  it('skips confirmation with --force even without a terminal', async () => {
    process.stdin.isTTY = false
    process.argv = [...argv.slice(0, 2), 'accounts', 'remove', email, '--force']

    await import('../../src/index.js')

    expect(createInterface).not.toHaveBeenCalled()
    expect(manager.hasAccount(email)).toBe(false)
    expect(manager.getActiveEmail()).toBe(other)
    expect(process.exitCode).toBe(exitCode)
  })
})
