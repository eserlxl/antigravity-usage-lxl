import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { ensureAccountDir, setActiveAccountEmail } from '../../src/accounts/index.js'
import { listAccountsCommand } from '../../src/commands/accounts.js'
import { doctorCommand } from '../../src/commands/doctor.js'
import { statusCommand } from '../../src/commands/status.js'
import { getAccountDir } from '../../src/core/env.js'
import { resetTokenManager } from '../../src/google/token-manager.js'

describe('login status across commands', () => {
  const email = 'test@example.com'
  const print = vi.fn()
  const soon = Date.now() + 240_000

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(print)
    vi.spyOn(console, 'warn').mockImplementation(print)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetTokenManager()
  })

  function output(command: () => void): string {
    print.mockClear()
    command()
    return print.mock.calls.flat().join('\n')
  }

  it.each([80, 100])('wraps complete account addresses at %i columns', width => {
    const columns = process.stdout.columns
    process.stdout.columns = width
    try {
      const emails = ['firstname.lastname.long@example-one.com', 'firstname.lastname.long@example-two.com']
      for (const email of emails) {
        ensureAccountDir(email)
        writeFileSync(join(getAccountDir(email), 'tokens.json'), '{}')
      }
      setActiveAccountEmail(emails[0])

      const result = stripVTControlCharacters(output(() => statusCommand({ all: true })))
      const lines = result.split('\n').filter(line => line.startsWith('│'))
      expect(lines.every(line => line.length <= 74)).toBe(true)
      const accounts = lines.slice(1).map(line => line.split('│')[1].trim()).join('')
      for (const email of emails) expect(accounts).toContain(email)
      expect(result).toContain('Invalid or missing')
    } finally {
      process.stdout.columns = columns
    }
  })

  it.each([
    [{}, '❌', 'Not logged in', 'Status: Not logged in'],
    [{ accessToken: 'a', expiresAt: 0 }, '❌', 'Not logged in', 'Status: Not logged in'],
    [{ accessToken: 'a', expiresAt: soon, email: 42 }, '✅', '✅ Logged in: Yes', 'Token valid: Yes'],
    [{ accessToken: 'a', expiresAt: soon, refreshToken: 'r' }, '⚠️', '⚠️ Logged in: Yes', 'No (needs refresh)'],
    [{ accessToken: 'a', expiresAt: 0, refreshToken: 'r' }, '⚠️', '⚠️ Logged in: Yes', 'No (needs refresh)']
  ] as const)('reports the same verdict for %j', (tokens, icon, single, doctor) => {
    ensureAccountDir(email)
    writeFileSync(join(getAccountDir(email), 'tokens.json'), JSON.stringify(tokens))
    setActiveAccountEmail(email)

    expect(output(() => listAccountsCommand()).match(/✅|⚠️|❌/g)).toEqual([icon])
    expect(output(() => statusCommand({ all: true })).match(/✅|⚠️|❌/g)).toEqual([icon])
    expect(output(statusCommand)).toContain(single)
    expect(output(() => statusCommand({ account: email }))).toContain(single)
    expect(output(doctorCommand)).toContain(doctor)
  })
})
