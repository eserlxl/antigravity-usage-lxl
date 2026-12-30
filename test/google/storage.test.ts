/**
 * Tests for token storage
 */

import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { getAccountManager } from '../../src/accounts/index.js'
import { getConfigDir, getTokensPath } from '../../src/core/env.js'
import { loadLegacyTokens } from '../../src/google/storage.js'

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
    expect(loadLegacyTokens()).toBeNull()
  })

  it('defaults a missing legacy refresh token and omits invalid optional fields', () => {
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify({
      accessToken: 'legacy', expiresAt: 123, email: {}, projectId: 42
    }))
    expect(loadLegacyTokens()).toStrictEqual({ accessToken: 'legacy', refreshToken: '', expiresAt: 123 })
  })

  it.each([
    ['access', 'new', false], ['new', 'refresh', false], ['new', 'new', true]
  ])('recognizes a legacy login without an email by its credentials (%s, %s)', (accessToken, refreshToken, kept) => {
    const email = 'test@example.com'
    mkdirSync(getConfigDir(), { recursive: true })
    writeFileSync(getTokensPath(), JSON.stringify({ accessToken: 'access', refreshToken: 'refresh', expiresAt: 123 }))

    getAccountManager().addAccount({ accessToken, refreshToken, expiresAt: 456, email }, email)

    expect(existsSync(getTokensPath())).toBe(kept)
  })
})
