import { randomUUID } from 'node:crypto'
import { closeSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'

export function writeJsonAtomic(path: string, value: unknown, mode: number): void {
  const json = JSON.stringify(value, null, 2)
  const temp = `${path}.${randomUUID()}.tmp`
  const fd = openSync(temp, 'wx', mode)
  try {
    try {
      writeFileSync(fd, json)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, path)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}
