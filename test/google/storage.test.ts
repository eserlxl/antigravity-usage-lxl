/**
 * Tests for token storage
 */

import { describe, it, expect } from 'vitest'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { getConfigDir, getTokensPath } from '../../src/core/env.js'
import { deleteTokens, hasTokens, loadTokens, saveTokens } from '../../src/google/storage.js'

describe('storage', () => {
  it.each([
    '{}',
    '{"accessToken":"","expiresAt":123}',
    '{"accessToken":true,"expiresAt":123}',
    '{"accessToken":"a","refreshToken":null,"expiresAt":123}',
    '{"accessToken":"a","expiresAt":"123"}',
    '{"accessToken":"a","expiresAt":1e309}'
  ])('rejects invalid legacy tokens %s', content => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), content)
    expect(loadTokens()).toBeNull()
  })

  it('defaults a missing legacy refresh token and omits invalid optional fields', () => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify({
      accessToken: 'legacy', expiresAt: 123, email: {}, projectId: 42
    }))
    expect(loadTokens()).toStrictEqual({ accessToken: 'legacy', refreshToken: '', expiresAt: 123 })
  })

  it.runIf(process.platform === 'linux')('replaces legacy tokens with a private file when the email is missing', () => {
    const tokens = { accessToken: 'old', refreshToken: 'refresh', expiresAt: 123456789 }
    saveTokens(tokens)
    const original = statSync(getTokensPath())

    const updated = { ...tokens, accessToken: 'new' }
    saveTokens(updated)
    const file = statSync(getTokensPath())
    expect(file.ino).not.toBe(original.ino)
    expect(file.mode & 0o777).toBe(0o600)
    expect(loadTokens()).toEqual(updated)
  })

  it('saves, loads and deletes tokens in the active account', () => {
    const tokens = {
      accessToken: 'test-access',
      refreshToken: 'test-refresh',
      expiresAt: 123456789,
      email: 'test@example.com'
    }
    expect(hasTokens()).toBe(false)
    saveTokens(tokens)
    expect(loadTokens()).toEqual(tokens)
    expect(deleteTokens()).toBe(true)
    expect(loadTokens()).toBeNull()
  })
})
