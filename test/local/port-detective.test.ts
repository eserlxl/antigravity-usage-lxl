import { exec } from 'child_process'
import { expect, it, vi } from 'vitest'
import { discoverPorts } from '../../src/local/port-detective.js'

vi.mock('child_process', () => ({ exec: vi.fn() }))

it.runIf(process.platform === 'linux')('matches the whole PID when ss falls back to netstat', async () => {
  const stdout = `
tcp  0 0 127.0.0.1:41001 0.0.0.0:* LISTEN 1123/other
tcp  0 0 127.0.0.1:41002 0.0.0.0:* LISTEN 123/agy
tcp6 0 0 :::41003        :::*      LISTEN 123/agy
tcp  0 0 127.0.0.1:41004 0.0.0.0:* LISTEN 1234/other
`
  vi.mocked(exec).mockImplementation(((cmd: string, _: any, callback: any) => {
    if (cmd.startsWith('ss ')) callback(new Error('ss unavailable'))
    else callback(null, { stdout })
  }) as any)

  expect(await discoverPorts(123)).toEqual([41002, 41003])
  // A pipe or a redirection would leave the command running when the shell is killed.
  expect(vi.mocked(exec).mock.calls.map(([cmd, options]) => [cmd, options])).toEqual(
    ['ss -tlnp', 'netstat -tlnp'].map(cmd => [cmd, expect.objectContaining({ timeout: 5000, killSignal: 'SIGKILL' })])
  )
})

it.runIf(process.platform === 'linux')('takes only the ports of the whole PID from ss', async () => {
  const stdout = `
LISTEN 0 4096 127.0.0.1:41001 0.0.0.0:* users:(("other",pid=1123,fd=3))
LISTEN 0 4096 127.0.0.1:41002 0.0.0.0:* users:(("agy",pid=123,fd=3))
`
  vi.mocked(exec).mockImplementation(((_: string, options: any, callback: any) => callback(null, { stdout })) as any)

  expect(await discoverPorts(123)).toEqual([41002])
})
