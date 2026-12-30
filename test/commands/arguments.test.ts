import { readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadAccountTokens, saveAccountTokens } from '../../src/accounts/index.js'
import { getGlobalConfigPath } from '../../src/core/env.js'

vi.mock('../../src/quota/service.js', () => ({ fetchQuota: vi.fn() }))

describe('account arguments', () => {
  const argv = process.argv
  const exitCode = process.exitCode
  const active = 'active@example.com'
  const other = 'other@example.com'
  const config = JSON.stringify({ activeAccount: active })
  const tokens = { accessToken: 'test', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000 }

  beforeEach(() => {
    vi.resetModules()
    process.argv = argv.slice(0, 2)
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn())
    for (const email of [active, other]) saveAccountTokens(email, { ...tokens, email })
    writeFileSync(getGlobalConfigPath(), config)
  })

  afterEach(() => {
    process.argv = argv
    process.exitCode = exitCode
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    for (const email of [active, other]) expect(loadAccountTokens(email)).toEqual({ ...tokens, email })
    expect(readFileSync(getGlobalConfigPath(), 'utf8')).toBe(config)
  })

  describe.each(['', ' \t '])('blank account %j', value => {
    it.each([
      'logout', 'accounts switch', 'accounts remove', 'accounts refresh', 'quota --account', 'status -a'
    ])('rejects %s during parsing', async command => {
      const manager = vi.spyOn(await import('../../src/accounts/index.js'), 'getAccountManager')
      process.argv.push(...command.split(' '), value)

      await expect(import('../../src/index.js')).rejects.toThrow('exit')

      expect(process.exit).toHaveBeenCalledWith(1)
      expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('Account email cannot be empty'))
      expect(manager).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['logout', active, other], ['accounts', 'remove', active, other, '--force'], ['accounts', 'bogus'],
    ['accounts', 'switch', active, other], ['accounts', 'add', active], ['login', active],
    ['status', active], ['quota', active]
  ])('rejects the extra argument in %s %s', async (...args) => {
    process.argv.push(...args)

    await expect(import('../../src/index.js')).rejects.toThrow('exit')

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('too many arguments'))
  })

  it.each([
    ['logout', other, '--all'], ['accounts', 'refresh', '--all', other],
    ['quota', '--account', other, '--all'], ['--all', '-a', other], ['status', '--all', '--account', other]
  ])('rejects conflicting selectors for %s before reading accounts', async (...args) => {
    const manager = vi.spyOn(await import('../../src/accounts/index.js'), 'getAccountManager')
    process.argv.push(...args)

    await import('../../src/index.js')

    expect(process.exitCode).toBe(1)
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('--all'))
    expect(manager).not.toHaveBeenCalled()
  })

  it.each([['logout'], ['status', '--account']])('fails for an unknown account with %s', async (...args) => {
    process.argv.push(...args, 'unknown@example.com')

    await import('../../src/index.js')

    expect(process.exitCode).toBe(1)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not found'))
  })

  it('lists accounts without a subcommand', async () => {
    process.argv.push('accounts')

    await import('../../src/index.js')

    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(active))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(other))
    expect(process.exitCode).toBe(exitCode)
  })

  it.each([
    { name: 'success', result: { success: true, email: active } as const, expectedExitCode: exitCode },
    { name: 'denied login', result: { success: false, error: 'access_denied' } as const, expectedExitCode: 1 }
  ])('runs accounts add with login options and messages on $name', async ({ result, expectedExitCode }) => {
    const run = async (command: string[]) => {
      vi.resetModules()
      vi.mocked(console.log).mockClear()
      vi.mocked(console.error).mockClear()
      process.exitCode = exitCode
      process.argv = [...argv.slice(0, 2), ...command, '--no-browser', '--manual', '-p', '8080']
      const flow = vi.spyOn(await import('../../src/google/oauth.js'), 'startOAuthFlow').mockResolvedValue(result)
      await import('../../src/index.js')
      return {
        flowCalls: [...flow.mock.calls],
        logs: [...vi.mocked(console.log).mock.calls],
        errors: [...vi.mocked(console.error).mock.calls],
        code: process.exitCode
      }
    }

    const loginRun = await run(['login'])
    const addRun = await run(['accounts', 'add'])

    expect(loginRun.flowCalls).toEqual([[{ noBrowser: true, manual: true, port: 8080 }]])
    expect(addRun).toEqual(loginRun)
    expect(addRun.code).toBe(expectedExitCode)
  })
})
