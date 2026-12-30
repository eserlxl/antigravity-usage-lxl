/**
 * Tests for environment utilities
 */

import { describe, it, expect, vi } from 'vitest'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getPlatform, getConfigDir, getTokensPath, getAccountsDir, getAccountDir } from '../../src/core/env.js'

describe('getPlatform', () => {
  it('should return a valid platform', () => {
    const platform = getPlatform()
    expect(['windows', 'macos', 'linux']).toContain(platform)
  })
})

describe('getConfigDir', () => {
  it.runIf(process.platform === 'linux')('uses XDG_CONFIG_HOME when set', () => {
    const configHome = join(homedir(), 'custom-config')
    vi.stubEnv('XDG_CONFIG_HOME', configHome)
    expect(getConfigDir()).toBe(join(configHome, 'antigravity-usage'))
  })

  it.runIf(process.platform === 'linux')('uses ~/.config when XDG_CONFIG_HOME is empty', () => {
    vi.stubEnv('XDG_CONFIG_HOME', '')
    expect(getConfigDir()).toBe(join(homedir(), '.config', 'antigravity-usage'))
  })

  it('should return a non-empty path', () => {
    const configDir = getConfigDir()
    expect(configDir).toBeTruthy()
    expect(configDir.length).toBeGreaterThan(0)
  })

  it('should include antigravity-usage in path', () => {
    const configDir = getConfigDir()
    expect(configDir).toContain('antigravity-usage')
  })
})

describe('getTokensPath', () => {
  it('should return a path ending with tokens.json', () => {
    const tokensPath = getTokensPath()
    expect(tokensPath).toMatch(/tokens\.json$/)
  })
})

describe('getAccountDir', () => {
  it('should keep ordinary address characters unchanged', () => {
    const email = 'First.Last_team-1@example.com'
    expect(getAccountDir(email)).toBe(join(getAccountsDir(), email))
  })

  it('should encode punctuation, literal escapes and Unicode in a single directory name', () => {
    expect(getAccountDir("name+%2B!'()*~/📨@example.com")).toBe(
      join(getAccountsDir(), 'name%2B%252B%21%27%28%29%2A%7E%2F%F0%9F%93%A8@example.com')
    )
  })

  it.each(['', '.', '..'])('should reject %j as an account directory', email => {
    expect(() => getAccountDir(email)).toThrow()
  })
})
