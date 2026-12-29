/**
 * Port prober - probes ports to find the Connect API endpoint
 */

import https from 'https'
import http from 'http'
import { debug } from '../core/logger.js'
import { USER_STATUS_REQUEST } from './connect-client.js'

const CONNECT_RPC_PATH = '/exa.language_server_pb.LanguageServerService/GetUserStatus'
const VALID_CONNECT_STATUSES = new Set([200, 401])

export interface ProbeResult {
  baseUrl: string
  protocol: 'https' | 'http'
  port: number
  statusCode: number
}

/**
 * Probes ports to find a working Connect API endpoint
 * Tries HTTPS first (with self-signed cert handling), then HTTP
 * @param ports Array of port numbers to probe
 * @param csrfToken Optional CSRF token for authentication
 * @param timeout Timeout per probe in ms (default 500ms)
 * @returns ProbeResult with working endpoint, or null if none found
 */
export async function probeForConnectAPI(ports: number[], csrfToken?: string, timeout = 500): Promise<ProbeResult | null> {
  debug('port-prober', `Probing ${ports.length} ports: ${ports.join(', ')}`)
  if (ports.length === 0) return null

  const pending = new Set<http.ClientRequest>()
  return new Promise(resolve => {
    let remaining = ports.length
    let fallback: ProbeResult | null = null
    let found = false

    function finish(result: ProbeResult | null) {
      if (found) return
      if (result?.statusCode === 200) {
        found = true
        resolve(result)
        for (const request of pending) request.destroy()
        return
      }

      // Another port may accept the same token even if this one returned 401.
      fallback ??= result
      if (--remaining === 0) resolve(fallback)
    }

    for (const port of ports) {
      probePort(port, 'https', timeout, pending, csrfToken)
        .then(result => {
          if (result || found) return result
          return probePort(port, 'http', timeout, pending, csrfToken)
        })
        .then(finish, () => finish(null))
    }
  })
}

function probePort(
  port: number,
  protocol: ProbeResult['protocol'],
  timeout: number,
  pending: Set<http.ClientRequest>,
  csrfToken?: string
): Promise<ProbeResult | null> {
  const transport = protocol === 'https' ? https : http
  let req: http.ClientRequest
  return new Promise<ProbeResult | null>(resolve => {
    const options: https.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path: CONNECT_RPC_PATH,
      method: 'POST',
      signal: AbortSignal.timeout(timeout),
      rejectUnauthorized: false, // Allow self-signed certificates
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        ...(csrfToken ? { 'X-Codeium-Csrf-Token': csrfToken } : {})
      }
    }

    req = transport.request(options, res => {
      let data = ''
      res.on('error', () => resolve(null))
      res.on('aborted', () => resolve(null))
      res.on('close', () => resolve(null))
      res.on('data', chunk => {
        if (protocol === 'http') data += chunk.toString()
      })
      res.on('end', () => {
        const mismatch = data.toLowerCase().includes('client sent an http request to an https server')
        if (mismatch || !res.statusCode || !VALID_CONNECT_STATUSES.has(res.statusCode)) {
          resolve(null)
          return
        }

        resolve({
          baseUrl: `${protocol}://127.0.0.1:${port}`,
          protocol,
          port,
          statusCode: res.statusCode
        })
      })
    })

    pending.add(req)
    req.on('error', err => {
      debug('port-prober', `${protocol} probe on port ${port} failed: ${err.message}`)
      resolve(null)
    })
    req.on('close', () => resolve(null))

    req.write(JSON.stringify(USER_STATUS_REQUEST))
    req.end()
  }).finally(() => pending.delete(req))
}
