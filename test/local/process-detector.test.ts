import fs, { readFileSync, utimesSync, writeFileSync } from 'fs'
import { homedir } from 'node:os'
import { join } from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { detectAntigravityProcesses } from '../../src/local/process-detector.js'
import * as child_process from 'child_process'

// Mock child_process exec
vi.mock('child_process', () => ({
  exec: vi.fn(),
}))
vi.mock(import('fs'), async importOriginal => ({
  ...await importOriginal(),
  readFileSync: vi.fn()
}))

describe('process-detector', () => {
  const originalPlatform = process.platform
  const cmdlines = new Map<string, string>()

  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(process, 'platform', { value: 'linux' })
    vi.stubEnv('ANTIGRAVITY_DISABLE_DAEMON_DISCOVERY', 'true')
    cmdlines.clear()
    vi.mocked(readFileSync).mockImplementation((path, options) => {
      if (!String(path).startsWith('/proc/')) return fs.readFileSync(path, options)
      const cmdline = cmdlines.get(String(path))
      if (!cmdline) throw new Error('Permission denied')
      return cmdline
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  })

  describe('detectAntigravityProcesses', () => {
    it('should extract info from Unix process list', async () => {
      const mockStdout = `
USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
user      1001  0.0  0.0   1234   567 ?        S    10:00   0:00 /usr/bin/some-process
user      1111  0.0  0.0  11576  6284 ?        Ss   10:00   0:00 /bin/bash -c cd /src/antigravity-usage && grep -- --csrf_token x
user      1234  1.0  2.0 555555 11111 ?        Sl   10:01   0:10 /path/to/antigravity --language-server --csrf_token=abc123token --extension_server_port=42001
user      9999  0.0  0.0   1111   222 ?        S    10:02   0:00 grep antigravity
`
      
      const mockExec = vi.mocked(child_process.exec)
      mockExec.mockImplementation(((cmd: string, ...rest: any[]) => {
        const callback = rest.at(-1)
        if (cmd === 'ps aux') {
          callback(null, { stdout: mockStdout, stderr: '' })
        } else {
          callback(new Error('Unknown command'), null)
        }
      }) as any)
      
      const result = await detectAntigravityProcesses()
      
      expect(result).toEqual([{
        pid: 1234,
        csrfToken: 'abc123token',
        advertisedPorts: [42001],
        commandLine: '/path/to/antigravity --language-server --csrf_token=abc123token --extension_server_port=42001'
      }])
    })

    it('finds the server when the process list is longer than the default exec limit', async () => {
      const line = (pid: number, command: string) => `user ${pid} 0 0 1 1 ? S 10:00 0:00 ${command}`
      const stdout = [line(1, `/bin/worker ${'x'.repeat(2 * 1024 * 1024)}`), line(2, '/opt/language_server_linux_x64')].join('\n')
      vi.mocked(child_process.exec).mockImplementation(((_: string, options: any, callback: any) => {
        if (stdout.length > (options.maxBuffer ?? 1024 * 1024)) callback(new RangeError('stdout maxBuffer length exceeded'))
        else callback(null, { stdout })
      }) as any)

      expect(await detectAntigravityProcesses()).toMatchObject([{ pid: 2 }])
    })

    it('puts a time limit on every command', async () => {
      vi.stubEnv('ANTIGRAVITY_DISABLE_DAEMON_DISCOVERY', 'false')
      vi.stubEnv('ANTIGRAVITY_DAEMON_DIR', homedir())
      writeFileSync(join(homedir(), 'hub_test.json'), JSON.stringify({ pid: 123 }))
      vi.mocked(child_process.exec).mockImplementation(((_: string, ...rest: any[]) => rest.at(-1)(null, { stdout: '' })) as any)

      await detectAntigravityProcesses()

      expect(vi.mocked(child_process.exec).mock.calls.map(([command]) => command)).toEqual([
        'pgrep -fi "agy|antigravity|language[-_]server"', 'ps aux'
      ])
      for (const [, options] of vi.mocked(child_process.exec).mock.calls) expect(options).toMatchObject({ timeout: 5000, killSignal: 'SIGKILL' })
    })

    it('uses Linux argument boundaries to identify the executable and its flags', async () => {
      cmdlines.set('/proc/11/cmdline', 'node\0/work/antigravity-usage\0--language-server\0')
      cmdlines.set('/proc/12/cmdline', '/opt/IDE - Preview/language_server_linux_x64\0')
      cmdlines.set('/proc/13/cmdline', '/bin/agy\0--note=--csrf_token=wrong\0--csrf_token\0two words\0--extension_server_port=43001\0')
      cmdlines.set('/proc/14/cmdline', '/opt/language-server\0')
      const stdout = [...cmdlines].map(([path, args]) =>
        `user ${path.split('/')[2]} 0 0 1 1 ? S 10:00 0:00 ${args.replaceAll('\0', ' ')}`
      ).join('\n')
      vi.mocked(child_process.exec).mockImplementation(((_: string, ...rest: any[]) => rest.at(-1)(null, { stdout })) as any)

      expect(await detectAntigravityProcesses()).toMatchObject([
        { pid: 12, advertisedPorts: [] },
        { pid: 13, csrfToken: 'two words', advertisedPorts: [43001] },
        { pid: 14, advertisedPorts: [] }
      ])
    })

    it('merges daemon records newest first, then adds ports and tokens from ps in process order', async () => {
      vi.stubEnv('ANTIGRAVITY_DISABLE_DAEMON_DISCOVERY', 'false')
      vi.stubEnv('ANTIGRAVITY_DAEMON_DIR', homedir())
      vi.spyOn(process, 'kill').mockReturnValue(true)
      cmdlines.set('/proc/55/cmdline', 'node\0/work/antigravity-usage\0--language-server\0')
      const records = [
        { pid: 22, httpPort: 41002, httpsPort: 41003, csrfToken: 'old' },
        { pid: 33, httpPort: 42001 },
        { pid: 22, httpPort: 41001, httpsPort: 41002, csrfToken: 'new' },
        { pid: 55, httpPort: 43001 }
      ]
      for (const [i, record] of records.entries()) {
        const path = join(homedir(), `hub_${i}.json`)
        writeFileSync(path, JSON.stringify(record))
        utimesSync(path, 100 + i, 100 + i)
      }
      const commands = [
        [11, '/bin/antigravity --language-server'],
        [33, '/bin/agy --csrf_token=from-ps'],
        [22, '/opt/language_server_linux_x64 --csrf_token=other --extension_server_port 41004'],
        [44, '/bin/language-server'],
        [55, 'node /work/antigravity-usage --language-server']
      ] as const
      vi.mocked(child_process.exec).mockImplementation(((cmd: string, ...rest: any[]) => {
        const callback = rest.at(-1)
        const pattern = new RegExp(cmd.split('"')[1], 'i')
        const stdout = cmd.startsWith('pgrep')
          ? commands.filter(([, command]) => pattern.test(command)).map(([pid]) => pid).join('\n')
          : commands.map(([pid, command]) => `user ${pid} 0 0 1 1 ? S 10:00 0:00 ${command}`).join('\n')
        callback(null, { stdout })
      }) as any)

      expect(await detectAntigravityProcesses()).toMatchObject([
        { pid: 22, advertisedPorts: [41001, 41002, 41003, 41004], csrfToken: 'new' },
        { pid: 33, advertisedPorts: [42001], csrfToken: 'from-ps' },
        { pid: 11, advertisedPorts: [] },
        { pid: 44, advertisedPorts: [] }
      ])
    })

    it('should handle missing arguments', async () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      
      const mockStdout = `
USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
user      5678  1.0  2.0 555555 11111 ?        Sl   10:01   0:10 /path/to/antigravity --language-server
`
      
      const mockExec = vi.mocked(child_process.exec)
      mockExec.mockImplementation(((cmd: string, ...rest: any[]) => {
        const callback = rest.at(-1)
        callback(null, { stdout: mockStdout, stderr: '' })
      }) as any)
      
      const result = await detectAntigravityProcesses()
      
      expect(result).toEqual([{
        pid: 5678,
        csrfToken: undefined,
        advertisedPorts: [],
        commandLine: '/path/to/antigravity --language-server'
      }])
    })

    it('returns an empty list if no process is found', async () => {
      const mockStdout = `
USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
user      1001  0.0  0.0   1234   567 ?        S    10:00   0:00 /usr/bin/some-process
`
      
      const mockExec = vi.mocked(child_process.exec)
      mockExec.mockImplementation(((cmd: string, ...rest: any[]) => {
        const callback = rest.at(-1)
        callback(null, { stdout: mockStdout, stderr: '' })
      }) as any)
      
      const result = await detectAntigravityProcesses()
      
      expect(result).toEqual([])
    })

    it('should handle Windows output (WMIC)', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      
      const mockStdout = `
Node,CommandLine,ProcessId
WIN-PC,"C:\\Program Files\\Antigravity\\antigravity.exe" --language-server --csrf_token "win-token" --extension_server_port 55555,2468
`
      
      const mockExec = vi.mocked(child_process.exec)
      mockExec.mockImplementation(((cmd: string, options: any, callback: any) => {
        // Handle varying signatures of exec
        const cb = typeof options === 'function' ? options : callback
        
        if (typeof cmd === 'string' && cmd.includes('wmic')) {
          cb(null, { stdout: mockStdout, stderr: '' })
        } else {
          cb(new Error('Command failed'), null)
        }
      }) as any)
      
      const result = await detectAntigravityProcesses()
      
      expect(result).toEqual([{
        pid: 2468,
        csrfToken: 'win-token',
        advertisedPorts: [55555],
        commandLine: '"C:\\Program Files\\Antigravity\\antigravity.exe" --language-server --csrf_token "win-token" --extension_server_port 55555'
      }])
    })

    it('should prefer Windows language server process when multiple antigravity candidates exist', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32' })

      const mockStdout = `
Node,CommandLine,ProcessId
WIN-PC,"C:\\Program Files\\Antigravity\\Antigravity.exe",1111
WIN-PC,"C:\\Users\\mrw-l\\.antigravity\\language_server_windows_x64.exe --csrf_token token-2 --extension_server_port 60479",2222
`

      const mockExec = vi.mocked(child_process.exec)
      mockExec.mockImplementation(((cmd: string, options: any, callback: any) => {
        const cb = typeof options === 'function' ? options : callback
        if (typeof cmd === 'string' && cmd.includes('wmic')) {
          cb(null, { stdout: mockStdout, stderr: '' })
        } else {
          cb(new Error('Command failed'), null)
        }
      }) as any)

      const result = await detectAntigravityProcesses()

      expect(result).toEqual([{
        pid: 2222,
        csrfToken: 'token-2',
        advertisedPorts: [60479],
        commandLine: '"C:\\Users\\mrw-l\\.antigravity\\language_server_windows_x64.exe --csrf_token token-2 --extension_server_port 60479"'
      }])
    })
  })
})
