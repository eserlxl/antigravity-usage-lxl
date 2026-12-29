/**
 * Global configuration management
 */

import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { getGlobalConfigPath } from '../core/env.js'
import { writeJsonAtomic } from '../core/files.js'
import { debug, warn } from '../core/logger.js'
import { DEFAULT_CONFIG, type GlobalConfig } from './types.js'

const warnedConfigs = new Set<string>()

function validateConfig(path: string, config: Partial<GlobalConfig>): void {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`Invalid config in ${path}`)
  }

  const { activeAccount = null, preferences = DEFAULT_CONFIG.preferences } = config
  if (activeAccount !== null && typeof activeAccount !== 'string') {
    throw new Error(`Invalid activeAccount in ${path}`)
  }
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    throw new Error(`Invalid preferences in ${path}`)
  }
  const { cacheTTL } = preferences
  if (cacheTTL !== undefined && (!Number.isFinite(cacheTTL) || cacheTTL < 0)) {
    throw new Error(`Invalid cacheTTL in ${path}`)
  }
}

function readConfig(path: string): GlobalConfig {
  let config: Partial<GlobalConfig>
  try {
    config = JSON.parse(readFileSync(path, 'utf-8'))
  } catch (err) {
    // A dangling symlink also gives ENOENT, but must not be replaced.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' && !lstatSync(path, { throwIfNoEntry: false })) {
      debug('config', 'No config file found, using defaults')
      return structuredClone(DEFAULT_CONFIG)
    }
    throw new Error(`Cannot read config file ${path}`, { cause: err })
  }

  validateConfig(path, config)
  return {
    ...DEFAULT_CONFIG,
    ...config,
    preferences: { ...DEFAULT_CONFIG.preferences, ...config.preferences }
  }
}

/**
 * Load global config from disk
 */
export function loadConfig(): GlobalConfig {
  const path = getGlobalConfigPath()
  try {
    return readConfig(path)
  } catch (err) {
    if (!warnedConfigs.has(path)) {
      warnedConfigs.add(path)
      warn(`${(err as Error).message}, using defaults`)
    }
    return structuredClone(DEFAULT_CONFIG)
  }
}

function writeConfig(path: string, config: GlobalConfig): void {
  validateConfig(path, config)
  mkdirSync(dirname(path), { recursive: true })
  debug('config', `Saving config to ${path}`)
  writeJsonAtomic(path, config, 0o600)
}

/**
 * Save global config to disk
 */
export function saveConfig(config: GlobalConfig): void {
  const path = getGlobalConfigPath()
  readConfig(path)
  writeConfig(path, config)
}

/**
 * Get the active account email
 */
export function getActiveAccountEmail(): string | null {
  const config = loadConfig()
  return config.activeAccount
}

/**
 * Set the active account email
 */
export function setActiveAccountEmail(email: string | null): void {
  const path = getGlobalConfigPath()
  const config = readConfig(path)
  config.activeAccount = email
  writeConfig(path, config)
}

/**
 * Get cache TTL in seconds
 */
export function getCacheTTL(): number {
  const config = loadConfig()
  return config.preferences.cacheTTL
}
