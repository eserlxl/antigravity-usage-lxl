/**
 * Tests for global configuration management
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { getConfigDir, getGlobalConfigPath } from '../../src/core/env.js'
import {
  loadConfig,
  saveConfig,
  getActiveAccountEmail,
  setActiveAccountEmail,
  getCacheTTL
} from '../../src/accounts/config.js'
import { DEFAULT_CONFIG } from '../../src/accounts/types.js'

describe('accounts/config', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('loadConfig', () => {
    it('should return default config when no config file exists', () => {
      const config = loadConfig()
      
      expect(config.version).toBe(DEFAULT_CONFIG.version)
      expect(config.activeAccount).toBe(null)
      expect(config.preferences.cacheTTL).toBe(300)
    })

    it('should give each missing-file load its own preferences', () => {
      loadConfig().preferences.cacheTTL = 0
      expect(getCacheTTL()).toBe(300)
    })
  })

  describe('damaged config', () => {
    beforeEach(() => {
      mkdirSync(getConfigDir(), { recursive: true })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    it.each([
      '{"activeAccount":',
      'null',
      '[]',
      '{"activeAccount":false}',
      '{"preferences":null}',
      '{"preferences":[]}',
      '{"preferences":{"cacheTTL":"60"}}',
      '{"preferences":{"cacheTTL":-1}}',
      '{"preferences":{"cacheTTL":1e309}}'
    ])('should warn once and preserve %s on switch and save', contents => {
      const path = getGlobalConfigPath()
      writeFileSync(path, contents)

      const config = loadConfig()
      expect(config).toEqual(DEFAULT_CONFIG)
      config.preferences.cacheTTL = 0
      expect(getCacheTTL()).toBe(300)
      expect(console.warn).toHaveBeenCalledOnce()
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(path))

      expect(() => setActiveAccountEmail('new@example.com')).toThrow(path)
      expect(() => saveConfig(config)).toThrow(path)
      expect(readFileSync(path, 'utf-8')).toBe(contents)
    })

    it.runIf(process.platform === 'linux').each(['config.json', 'missing.json'])(
      'should leave an unreadable link to %s alone',
      target => {
        const path = getGlobalConfigPath()
        symlinkSync(target, path)
        expect(loadConfig()).toEqual(DEFAULT_CONFIG)
        expect(console.warn).toHaveBeenCalledOnce()
        expect(() => setActiveAccountEmail('new@example.com')).toThrow(path)
        expect(() => saveConfig(DEFAULT_CONFIG)).toThrow(path)
        expect(readlinkSync(path)).toBe(target)
      }
    )
  })

  describe('saveConfig / loadConfig', () => {
    it('should save and load config', () => {
      const config = {
        version: '2.0',
        activeAccount: 'test@example.com',
        preferences: {
          cacheTTL: 600
        }
      }
      
      saveConfig(config)
      const loaded = loadConfig()
      
      expect(loaded.activeAccount).toBe('test@example.com')
      expect(loaded.preferences.cacheTTL).toBe(600)
    })

    it('should reject a non-finite TTL before replacing a valid config', () => {
      const path = getGlobalConfigPath()
      saveConfig(DEFAULT_CONFIG)
      const original = readFileSync(path)
      const config = loadConfig()
      config.preferences.cacheTTL = NaN
      expect(() => saveConfig(config)).toThrow(path)
      expect(readFileSync(path)).toEqual(original)
    })

    it.runIf(process.platform === 'linux')('should replace a partial config privately and preserve a zero TTL', () => {
      const path = getGlobalConfigPath()
      mkdirSync(getConfigDir(), { recursive: true })
      writeFileSync(path, '{"preferences":{"cacheTTL":0}}')
      const original = statSync(path)

      setActiveAccountEmail('new@example.com')
      const updated = statSync(path)
      expect(updated.ino).not.toBe(original.ino)
      expect(updated.mode & 0o777).toBe(0o600)
      expect(getCacheTTL()).toBe(0)
    })
  })

  describe('getActiveAccountEmail / setActiveAccountEmail', () => {
    it('should get and set active account', () => {
      expect(getActiveAccountEmail()).toBe(null)
      
      setActiveAccountEmail('user@example.com')
      expect(getActiveAccountEmail()).toBe('user@example.com')
      
      setActiveAccountEmail('other@example.com')
      expect(getActiveAccountEmail()).toBe('other@example.com')
      
      setActiveAccountEmail(null)
      expect(getActiveAccountEmail()).toBe(null)
    })
  })

  describe('getCacheTTL', () => {
    it('should return default cache TTL', () => {
      expect(getCacheTTL()).toBe(300)
    })

    it('should return configured cache TTL', () => {
      const config = loadConfig()
      config.preferences.cacheTTL = 120
      saveConfig(config)
      
      expect(getCacheTTL()).toBe(120)
    })
  })
})
