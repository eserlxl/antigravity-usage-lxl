import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActiveAccountEmail } from '../../src/accounts/config.js'
import { getAccountManager } from '../../src/accounts/index.js'
import {
  currentAccountCommand,
  refreshAccountCommand,
  removeAccountCommand,
  switchAccountCommand
} from '../../src/commands/accounts.js'
import { getAccountDir, getGlobalConfigPath } from '../../src/core/env.js'

const question = vi.fn()
const close = vi.fn()
const listenOnce = vi.fn()
vi.mock('node:readline/promises', () => ({
  createInterface: vi.fn(() => ({ question, close, once: listenOnce }))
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

  it('cancels removal when input closes without an answer', async () => {
    question.mockReturnValueOnce(new Promise(() => {}))
    const removal = removeAccountCommand(email, {})
    expect(listenOnce).toHaveBeenCalledWith('close', expect.any(Function))
    listenOnce.mock.calls[0][1]()
    await removal

    expect(console.log).toHaveBeenCalledWith('Removal cancelled.')
    expect(process.exitCode).toBe(1)
    expect(manager.getTokens(email)).toEqual({ ...tokens, email })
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

describe('accounts current', () => {
  const email = 'current@example.com'
  const missing = 'bob@example.com'
  const damaged = 'damaged@example.com'
  const tokens = { accessToken: 'test', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }
  const manager = getAccountManager()
  let output: string[]

  beforeEach(() => {
    output = []
    const capture = (message = '') => { output.push(message) }
    vi.spyOn(console, 'log').mockImplementation(capture)
    vi.spyOn(console, 'warn').mockImplementation(capture)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the status of a usable account', () => {
    manager.addAccount({ ...tokens, email }, email)

    currentAccountCommand()

    expect(output).toEqual([
      '',
      `📍 Active account: ${email}`,
      '   Status: ✅ valid',
      `   Token expires: ${new Date(tokens.expiresAt).toLocaleString()}`,
      ''
    ])
  })

  it.each([false, true])('names missing credentials and the next command (other accounts: %s)', others => {
    if (others) manager.addAccount({ ...tokens, email }, email)
    setActiveAccountEmail(missing)

    currentAccountCommand()

    const text = output.join('\n')
    expect(text).toContain('credentials of this account are missing or damaged')
    expect(text).toContain('`antigravity-usage login`')
    expect(text.includes('`antigravity-usage accounts switch <email>`')).toBe(others)
  })

  it.each([false, true])('names damaged credentials and the next command (other accounts: %s)', others => {
    if (others) manager.addAccount({ ...tokens, email }, email)
    manager.addAccount({ ...tokens, email: damaged }, damaged)
    writeFileSync(join(getAccountDir(damaged), 'tokens.json'), '{')

    currentAccountCommand()

    const text = output.join('\n')
    expect(text).toContain('Status: ❌ invalid')
    expect(text).toContain('credentials of this account are missing or damaged')
    expect(text).toContain('`antigravity-usage login`')
    expect(text.includes('`antigravity-usage accounts switch <email>`')).toBe(others)
  })

  it('asks for a login when no account is active', () => {
    currentAccountCommand()

    const text = output.join('\n')
    expect(text).toContain('No active account set.')
    expect(text).toContain('`antigravity-usage login`')
    expect(text).not.toContain('credentials')
  })
})

describe('accounts switch', () => {
  const exitCode = process.exitCode
  const first = 'first@example.com'
  const second = 'second@example.com'
  const missing = 'missing@example.com'
  const tokens = { accessToken: 'test', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }
  const manager = getAccountManager()
  let output: string[]

  beforeEach(() => {
    output = []
    const capture = (message = '') => { output.push(message) }
    vi.spyOn(console, 'log').mockImplementation(capture)
    vi.spyOn(console, 'error').mockImplementation(capture)
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
  })

  afterEach(() => {
    process.exitCode = exitCode
    vi.restoreAllMocks()
  })

  it('switches the active account in config for a known address', () => {
    manager.addAccount({ ...tokens, email: first }, first)
    manager.addAccount({ ...tokens, email: second }, second)
    expect(manager.getActiveEmail()).toBe(second)

    switchAccountCommand(first)

    expect(manager.getActiveEmail()).toBe(first)
    expect(JSON.parse(readFileSync(getGlobalConfigPath(), 'utf8')).activeAccount).toBe(first)
    expect(output).toEqual([`✅ Switched to account: ${first}`])
    expect(process.exit).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  it('keeps config unchanged and lists available accounts for an unknown address', () => {
    manager.addAccount({ ...tokens, email: first }, first)
    manager.addAccount({ ...tokens, email: second }, second)
    const config = readFileSync(getGlobalConfigPath())

    expect(() => switchAccountCommand(missing)).toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(readFileSync(getGlobalConfigPath())).toEqual(config)
    expect(manager.getActiveEmail()).toBe(second)
    const text = output.join('\n')
    expect(text).toContain(`❌ Account '${missing}' not found.`)
    expect(text).toContain('Available accounts:')
    expect(text).toContain(`  - ${first}`)
    expect(text).toContain(`  - ${second}`)
  })

  it('suggests login for an unknown address when there are no accounts', () => {
    expect(() => switchAccountCommand(missing)).toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(manager.getActiveEmail()).toBeNull()
    const text = output.join('\n')
    expect(text).toContain(`❌ Account '${missing}' not found.`)
    expect(text).toContain('`antigravity-usage login`')
  })
})

describe('accounts refresh', () => {
  const exitCode = process.exitCode
  const valid = 'valid@example.com'
  const expired = 'expired@example.com'
  const missing = 'missing@example.com'
  const manager = getAccountManager()
  let output: string[]
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

  const validTokens = (email: string) => ({
    accessToken: 'valid-access',
    refreshToken: 'valid-refresh',
    expiresAt: Date.now() + 3_600_000,
    email
  })

  const expiredTokens = (email: string) => ({
    accessToken: 'old-access',
    refreshToken: 'expired-refresh',
    expiresAt: 0,
    email
  })

  beforeEach(() => {
    vi.useFakeTimers()
    output = []
    const capture = (message = '') => { output.push(message) }
    vi.spyOn(console, 'log').mockImplementation(capture)
    vi.spyOn(console, 'warn').mockImplementation(capture)
    vi.spyOn(console, 'error').mockImplementation(capture)
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      expires_in: 3600
    }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    process.exitCode = exitCode
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('skips refreshing an account whose token is still valid', async () => {
    const stored = validTokens(valid)
    manager.addAccount(stored, valid)

    await refreshAccountCommand(valid, {})

    expect(fetchMock).not.toHaveBeenCalled()
    expect(manager.getTokens(valid)).toEqual(stored)
    expect(output).toEqual([
      `\n🔄 Refreshing ${valid}...`,
      `Token for ${valid} is still valid.`
    ])
    expect(process.exit).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  it('refreshes and saves an expired active account token with one check mark', async () => {
    manager.addAccount(expiredTokens(expired), expired)

    await refreshAccountCommand(undefined, {})

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: expect.stringContaining('refresh_token=expired-refresh') })
    )
    expect(manager.getTokens(expired)).toEqual({
      email: expired,
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: Date.now() + 3_600_000
    })
    expect(output).toEqual([
      `\n🔄 Refreshing ${expired}...`,
      `✅ Token refreshed for ${expired}`
    ])
    expect(process.exit).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  it('refreshes only expired accounts with --all and prints one check mark per line', async () => {
    const kept = validTokens(valid)
    manager.addAccount(kept, valid)
    manager.addAccount(expiredTokens(expired), expired)

    await refreshAccountCommand(undefined, { all: true })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: expect.stringContaining('refresh_token=expired-refresh') })
    )
    expect(manager.getTokens(valid)).toEqual(kept)
    expect(manager.getTokens(expired)).toEqual({
      email: expired,
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: Date.now() + 3_600_000
    })
    expect(output).toContain(`✅ ${expired}`)
    expect(output).toContain(`⏭️  ${valid} (token still valid)`)
    expect(output).toContain('✅ 1 account(s) refreshed, 1 still valid.')
    const checkLines = output.flatMap(entry => entry.split('\n')).filter(line => line.includes('✅'))
    expect(checkLines).toEqual([
      `✅ ${expired}`,
      '✅ 1 account(s) refreshed, 1 still valid.'
    ])
    expect(process.exit).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  it('names only refreshed accounts with --all when none are still valid', async () => {
    const second = 'second@example.com'
    manager.addAccount(expiredTokens(expired), expired)
    manager.addAccount(expiredTokens(second), second)

    await refreshAccountCommand(undefined, { all: true })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(output).toContain('✅ 2 account(s) refreshed.')
    expect(output.join('\n')).not.toContain('still valid')
    expect(process.exitCode).toBe(exitCode)
  })

  it('names only still valid accounts with --all when none are refreshed', async () => {
    const second = 'second@example.com'
    manager.addAccount(validTokens(valid), valid)
    manager.addAccount(validTokens(second), second)

    await refreshAccountCommand(undefined, { all: true })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(output).toContain('✅ 2 account(s) still valid.')
    expect(output.join('\n')).not.toContain('refreshed')
    expect(process.exitCode).toBe(exitCode)
  })

  it('keeps failure text and exit code with --all when a refresh fails', async () => {
    manager.addAccount(validTokens(valid), valid)
    manager.addAccount(expiredTokens(expired), expired)
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }))

    await refreshAccountCommand(undefined, { all: true })

    expect(output).toContain('⚠️  Failed to refresh 1 of 2 account(s).')
    expect(process.exitCode).toBe(1)
  })

  it('exits with 0 for --all when there are no accounts', async () => {
    await refreshAccountCommand(undefined, { all: true })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(output).toEqual(['⚠️  No accounts to refresh.'])
    expect(process.exit).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(exitCode)
  })

  it('exits with 1 when no account is specified and none is active', async () => {
    await expect(refreshAccountCommand(undefined, {})).rejects.toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(output.join('\n')).toContain('❌ No account specified and no active account.')
  })

  it('exits with 1 for an unknown account address', async () => {
    const kept = validTokens(valid)
    manager.addAccount(kept, valid)

    await expect(refreshAccountCommand(missing, {})).rejects.toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(manager.getTokens(valid)).toEqual(kept)
    expect(output).toEqual([`❌ Account '${missing}' not found.`])
  })
})
