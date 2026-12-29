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
  expect(vi.mocked(exec).mock.calls.map(([, options]) => options)).toEqual([
    expect.objectContaining({ timeout: 5000 }), expect.objectContaining({ timeout: 5000 })
  ])
})
