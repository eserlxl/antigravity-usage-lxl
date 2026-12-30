import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setActiveAccountEmail } from '../../src/accounts/config.js'
import { ensureAccountDir } from '../../src/accounts/storage.js'
import { doctorCommand } from '../../src/commands/doctor.js'
import { getAccountDir, getAccountsDir, getConfigDir, getTokensPath } from '../../src/core/env.js'
import { resetTokenManager } from '../../src/google/token-manager.js'

describe('doctor', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    resetTokenManager()
  })

  it.each(['test@example.com', 'test+account@example.com'])(
    'masks the active account %s and shows the storage status', email => {
      ensureAccountDir(email)
      writeFileSync(join(getAccountDir(email), 'tokens.json'), JSON.stringify({
        accessToken: 'test', expiresAt: Date.now() + 600_000, email
      }))
      setActiveAccountEmail(email)
      const print = vi.spyOn(console, 'log').mockImplementation(() => {})

      doctorCommand()

      const output = print.mock.calls.flat().join('\n')
      expect(output).not.toContain(email)
      expect(output).toContain(`Config dir: ${getConfigDir()}`)
      expect(output).toContain(`Tokens file: ${join(getAccountsDir(), 'te**@example.com', 'tokens.json')}`)
      expect(output).toContain('Tokens exist: Yes')
      expect(output).toContain('Email: te**@example.com')
    }
  )

  it('shows the legacy tokens path and whether it exists', () => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), '{}')
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})

    doctorCommand()

    const output = print.mock.calls.flat().join('\n')
    expect(output).toContain(`Tokens file: ${getTokensPath()}`)
    expect(output).toContain('Tokens exist: Yes')
  })
})
