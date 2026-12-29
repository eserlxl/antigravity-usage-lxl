/**
 * Process detector - finds running Antigravity language server processes
 */

import { exec } from 'child_process'
import { promisify } from 'util'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { debug } from '../core/logger.js'

const execAsync = promisify(exec)
const SERVER_EXECUTABLE = /(^|\/)(antigravity|agy|language[-_]server)[^/]*$/i

export interface AntigravityProcessInfo {
  pid: number
  csrfToken?: string
  advertisedPorts: number[]
  commandLine: string
}

export async function detectAntigravityProcesses(): Promise<AntigravityProcessInfo[]> {
  const daemons = await detectFromDaemonFiles()
  if (process.platform === 'win32') {
    const candidate = daemons[0] ?? await detectOnWindows()
    return candidate ? [candidate] : []
  }

  const candidates = new Map<number, AntigravityProcessInfo>()
  for (const candidate of [...daemons, ...await detectOnUnix()]) {
    const existing = candidates.get(candidate.pid)
    if (existing) {
      existing.csrfToken ||= candidate.csrfToken
      existing.advertisedPorts = [...new Set([...existing.advertisedPorts, ...candidate.advertisedPorts])]
    } else {
      candidates.set(candidate.pid, candidate)
    }
  }
  return [...candidates.values()]
}

/**
 * Read daemon discovery metadata from ~/.gemini/antigravity/daemon/hub_*.json
 */
async function detectFromDaemonFiles(): Promise<AntigravityProcessInfo[]> {
  // Allow disabling daemon file detection via env var for testing or legacy mode
  if (process.env.ANTIGRAVITY_DISABLE_DAEMON_DISCOVERY === 'true') {
    return []
  }

  const candidates: AntigravityProcessInfo[] = []
  try {
    const customDaemonDir = process.env.ANTIGRAVITY_DAEMON_DIR
    const daemonDir = customDaemonDir || join(homedir(), '.gemini', 'antigravity', 'daemon')
    if (!existsSync(daemonDir)) {
      return []
    }

    const files = readdirSync(daemonDir).filter(f => f.startsWith('hub_') && f.endsWith('.json'))
    if (files.length === 0) {
      return []
    }

    // Sort files by mtime descending (newest first)
    const fileEntries = files.map(file => {
      const fullPath = join(daemonDir, file)
      let mtimeMs: number
      try {
        const stat = statSync(fullPath)
        mtimeMs = stat.mtimeMs
      } catch {
        mtimeMs = 0
      }
      return { file, fullPath, mtimeMs }
    }).sort((a, b) => b.mtimeMs - a.mtimeMs)

    // Get active PID set for process validation
    const activePids = await getActiveAgyPids()

    for (const { file, fullPath } of fileEntries) {
      try {
        const content = readFileSync(fullPath, 'utf-8')
        const data = JSON.parse(content)

        if (!data.pid || typeof data.pid !== 'number' || (activePids && !activePids.has(data.pid))) {
          continue
        }

        // A recycled PID can match pgrep through an argument of an unrelated process.
        const args = readLinuxArgs(data.pid)
        if (args && !SERVER_EXECUTABLE.test(args[0])) continue

        try {
          process.kill(data.pid, 0)
        } catch {
          continue
        }

        const advertisedPorts = parsePorts(data.httpPort, data.httpsPort)
        candidates.push({
          pid: data.pid,
          csrfToken: data.csrfToken,
          advertisedPorts,
          commandLine: `agy.exe --daemon-file=${file} --hub-port=${advertisedPorts[0]}`
        })
        if (process.platform === 'win32') break
      } catch (err) {
        debug('process-detector', `Failed to parse daemon file ${file}`, err)
      }
    }
  } catch (err) {
    debug('process-detector', 'Error detecting from daemon files', err)
  }

  return candidates
}

/**
 * Get active language server PID set
 */
async function getActiveAgyPids(): Promise<Set<number> | null> {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq agy.exe" /FO CSV')
      const pids = new Set<number>()
      const lines = stdout.split('\n')
      for (const line of lines) {
        const match = line.match(/"agy\.exe","(\d+)"/i)
        if (match) {
          const pid = parseInt(match[1], 10)
          if (!isNaN(pid)) {
            pids.add(pid)
          }
        }
      }
      return pids.size > 0 ? pids : null
    } else {
      const { stdout } = await execAsync('pgrep -fi "agy|antigravity|language[-_]server"', { timeout: 5000, killSignal: 'SIGKILL' })
      const pids = new Set<number>()
      for (const line of stdout.split('\n')) {
        const pid = parseInt(line.trim(), 10)
        if (!isNaN(pid)) {
          pids.add(pid)
        }
      }
      return pids.size > 0 ? pids : null
    }
  } catch {
    return null
  }
}

/**
 * Detect Antigravity process on Unix-like systems (macOS, Linux)
 */
async function detectOnUnix(): Promise<AntigravityProcessInfo[]> {
  const candidates: AntigravityProcessInfo[] = []
  try {
    // Long command lines of other programs can exceed the default limit of 1 MiB.
    const { stdout } = await execAsync('ps aux', { timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 })

    for (const line of stdout.split('\n')) {
      if (!/antigravity|agy|language[-_]server/i.test(line) || line.toLowerCase().includes('server installation script')) {
        continue
      }

      const processInfo = parseUnixProcessLine(line)
      if (processInfo) {
        candidates.push(processInfo)
      }
    }
  } catch (err) {
    debug('process-detector', 'Error detecting process on Unix', err)
  }
  return candidates
}

function readLinuxArgs(pid: number): string[] | undefined {
  if (process.platform !== 'linux') return undefined
  try {
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf-8')
    return cmdline ? cmdline.split('\0') : undefined
  } catch {
    // Restricted procfs mounts can leave only the ps command line available.
    return undefined
  }
}

/**
 * Parse a Unix ps output line to extract process info
 */
function parseUnixProcessLine(line: string): AntigravityProcessInfo | null {
  // ps aux format: USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND...
  const parts = line.trim().split(/\s+/)
  
  if (parts.length < 11) {
    return null
  }
  
  const pid = parseInt(parts[1], 10)
  if (isNaN(pid)) {
    return null
  }
  
  const args = readLinuxArgs(pid)
  const commandLine = args ? args.join(' ').trimEnd() : parts.slice(10).join(' ')

  // A shell or an editor can carry the same words in its arguments.
  const executable = args?.[0] ?? commandLine.split(' -')[0]
  if (!SERVER_EXECUTABLE.test(executable)) return null
  if (!/language[-_]server|lsp|--csrf_token|--extension_server_port|--hub-port/i.test(commandLine)) {
    return null
  }

  const command = args ?? commandLine
  return {
    pid,
    csrfToken: extractArgument(command, '--csrf_token') || undefined,
    advertisedPorts: parsePorts(extractArgument(command, '--extension_server_port'), extractArgument(command, '--hub-port')),
    commandLine
  }
}

/**
 * Detect Antigravity process on Windows
 */
async function detectOnWindows(): Promise<AntigravityProcessInfo | null> {
  try {
    // Use WMIC to get process details with command line
    const { stdout } = await execAsync(
      'wmic process where "name like \'%antigravity%\' or commandline like \'%antigravity%\'" get processid,commandline /format:csv',
      { maxBuffer: 10 * 1024 * 1024 } // 10MB buffer for long command lines
    )
    
    const lines = stdout.split('\n').filter(line => line.trim() && !line.includes('Node,CommandLine,ProcessId'))
    const candidates: AntigravityProcessInfo[] = []

    for (const line of lines) {
      // CSV format: Node,CommandLine,ProcessId
      const parts = line.split(',')
      if (parts.length >= 3) {
        const commandLine = parts.slice(1, -1).join(',') // Command line might contain commas
        const pid = parseInt(parts[parts.length - 1].trim(), 10)
        
        if (!isNaN(pid) && commandLine.toLowerCase().includes('antigravity')) {
          candidates.push({
            pid,
            csrfToken: extractArgument(commandLine, '--csrf_token') || undefined,
            advertisedPorts: parsePorts(extractArgument(commandLine, '--extension_server_port')),
            commandLine
          })
        }
      }
    }

    const selected = selectBestWindowsCandidate(candidates)
    if (selected) {
      debug('process-detector', `Selected Antigravity process on Windows: PID ${selected.pid}`)
      return selected
    }
    
    // Fallback: try PowerShell if WMIC doesn't work
    return await detectOnWindowsPowerShell()
  } catch (err) {
    debug('process-detector', 'Error detecting process on Windows with WMIC, trying PowerShell', err)
    return await detectOnWindowsPowerShell()
  }
}

/**
 * Fallback Windows detection using PowerShell
 */
async function detectOnWindowsPowerShell(): Promise<AntigravityProcessInfo | null> {
  try {
    const { stdout } = await execAsync(
      'powershell -Command "Get-Process | Where-Object { $_.ProcessName -like \'*antigravity*\' -or $_.ProcessName -like \'agy*\' } | Select-Object Id, ProcessName | ConvertTo-Json"'
    )
    
    if (!stdout.trim()) {
      return null
    }
    
    const processes = JSON.parse(stdout)
    const processList = Array.isArray(processes) ? processes : [processes]
    
    const candidates: AntigravityProcessInfo[] = []

    for (const proc of processList) {
      if (proc.Id) {
        // Get command line for this process
        const { stdout: cmdLine } = await execAsync(
          `powershell -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId = ${proc.Id}').CommandLine"`
        )
        
        const commandLine = cmdLine.trim()
        const lowerCmd = commandLine.toLowerCase()
        if (!lowerCmd.includes('antigravity') && !lowerCmd.includes('agy')) {
          continue
        }

        candidates.push({
          pid: proc.Id,
          csrfToken: extractArgument(commandLine, '--csrf_token') || undefined,
          advertisedPorts: parsePorts(extractArgument(commandLine, '--extension_server_port') || extractArgument(commandLine, '--hub-port')),
          commandLine
        })
      }
    }

    const selected = selectBestWindowsCandidate(candidates)
    if (selected) {
      debug('process-detector', `Selected Antigravity process on Windows (PowerShell): PID ${selected.pid}`)
      return selected
    }

    return null
  } catch (err) {
    debug('process-detector', 'Error detecting process on Windows with PowerShell', err)
    return null
  }
}

function parsePorts(...values: (string | number | null)[]): number[] {
  return [...new Set(values.map(Number).filter(port => Number.isInteger(port) && port > 0 && port <= 65535))]
}

function scoreWindowsCandidate(candidate: AntigravityProcessInfo): number {
  const lower = candidate.commandLine.toLowerCase()

  let score = 0
  if (lower.includes('antigravity')) score += 1
  if (lower.includes('lsp')) score += 5
  if (candidate.advertisedPorts.length) score += 10
  if (candidate.csrfToken) score += 20
  if (
    lower.includes('language_server') ||
    lower.includes('language-server') ||
    lower.includes('exa.language_server_pb')
  ) {
    score += 50
  }

  return score
}

function selectBestWindowsCandidate(candidates: AntigravityProcessInfo[]): AntigravityProcessInfo | null {
  if (candidates.length === 0) {
    return null
  }

  debug('process-detector', `Found ${candidates.length} Antigravity candidate process(es) on Windows`)

  let best: AntigravityProcessInfo | null = null
  let bestScore = -1
  for (const candidate of candidates) {
    const score = scoreWindowsCandidate(candidate)
    if (score > bestScore) {
      best = candidate
      bestScore = score
    }
  }

  if (best) {
    debug('process-detector', `Selected PID ${best.pid} with score ${bestScore}`)
  }

  return best
}

/**
 * Extract argument value from command line
 * Supports formats: --arg=value and --arg value
 */
function extractArgument(commandLine: string | string[], argName: string): string | null {
  if (Array.isArray(commandLine)) {
    for (let i = 1; i < commandLine.length; i++) {
      const arg = commandLine[i]
      if (arg === argName) return commandLine[i + 1] ?? null
      if (arg.startsWith(`${argName}=`)) return arg.slice(argName.length + 1)
    }
    return null
  }

  // Try --arg=value format
  const eqRegex = new RegExp(`${argName}=([^\\s"']+|"[^"]*"|'[^']*')`, 'i')
  const eqMatch = commandLine.match(eqRegex)
  if (eqMatch) {
    return eqMatch[1].replace(/^["']|["']$/g, '') // Remove quotes
  }
  
  // Try --arg value format
  const spaceRegex = new RegExp(`${argName}\\s+([^\\s"']+|"[^"]*"|'[^']*')`, 'i')
  const spaceMatch = commandLine.match(spaceRegex)
  if (spaceMatch) {
    return spaceMatch[1].replace(/^["']|["']$/g, '') // Remove quotes
  }
  
  return null
}
