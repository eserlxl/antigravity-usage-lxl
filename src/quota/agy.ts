import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { parseQuotaGroups } from '../google/parser.js'
import type { QuotaSnapshot } from './types.js'

const execFileAsync = promisify(execFile)

interface AgyGroup {
  name: string
  description?: string
  buckets?: {
    id: string
    name: string
    description?: string
    window: string
    remaining_fraction?: number
    reset_time?: string
  }[]
}

export async function fetchQuotaAgy(timeout = 15_000): Promise<QuotaSnapshot> {
  // agy ignores SIGTERM, the default timeout signal.
  const usage = execFileAsync('agy', ['usage', '--json'], { timeout, killSignal: 'SIGKILL' })
  usage.child.stdin?.end()
  let stdout: string
  try {
    stdout = (await usage).stdout
  } catch (err) {
    if ((err as { killed?: boolean }).killed) {
      throw new Error(`timed out after ${timeout / 1000} seconds`, { cause: err })
    }
    throw err
  }

  const response = JSON.parse(stdout)
  const groups: AgyGroup[] = response?.command?.data?.groups
  if (
    response?.status !== 'SUCCESS' ||
    response.command?.name !== 'usage' ||
    !Array.isArray(groups) ||
    groups.length === 0
  ) {
    throw new Error('Invalid or empty agy usage response')
  }

  const quotaGroups = parseQuotaGroups({
    groups: groups.map(({ name, description, buckets = [] }) => ({
      displayName: name,
      description,
      buckets: buckets.map(bucket => ({
        bucketId: bucket.id,
        displayName: bucket.name,
        description: bucket.description,
        window: bucket.window,
        remainingFraction: bucket.remaining_fraction,
        resetTime: bucket.reset_time
      }))
    }))
  })
  return { timestamp: new Date().toISOString(), method: 'agy', models: [], quotaGroups }
}
