/**
 * Tests for token storage
 */

import { describe, it, expect } from 'vitest'
import { statSync } from 'node:fs'
import { getTokensPath } from '../../src/core/env.js'
import { deleteTokens, hasTokens, loadTokens, saveTokens } from '../../src/google/storage.js'

describe('storage', () => {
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
