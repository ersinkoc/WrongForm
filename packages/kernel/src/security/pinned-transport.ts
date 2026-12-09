import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable, pipeline } from 'node:stream'
import type { RequestTransport } from '@oxog/requestkit'
import type { ResolvedAddress } from './address-policy.js'

function hostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/gu, '')
}

export function createPinnedTransport(target: ResolvedAddress, ca?: string[]): RequestTransport {
  return request => new Promise((resolve, reject) => {
    const url = new URL(request.url)
    const secure = url.protocol === 'https:'
    const send = secure ? httpsRequest : httpRequest
    const remote = hostname(url)
    const outgoing = send({
      hostname: target.address,
      family: target.family,
      port: url.port ? Number(url.port) : secure ? 443 : 80,
      path: url.pathname + url.search,
      method: request.method,
      headers: { ...Object.fromEntries(request.headers), host: url.host },
      agent: false,
      signal: request.signal,
      ...(secure && { rejectUnauthorized: true, ...(ca && { ca }), ...(isIP(remote) === 0 && { servername: remote }) }),
    }, incoming => {
      const status = incoming.statusCode ?? 502
      if (status < 200 || status > 599) {
        incoming.destroy()
        reject(new Error('Unsupported HTTP response status'))
        return
      }
      try {
        const headers = new Headers()
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue
          for (const part of Array.isArray(value) ? value : [value]) headers.append(name, part)
        }
        const withoutBody = request.method === 'HEAD' || status === 204 || status === 205 || status === 304
        if (withoutBody) incoming.resume()
        resolve(new Response(withoutBody ? null : Readable.toWeb(incoming), {
          status, headers, statusText: incoming.statusMessage ?? '',
        }))
      } catch (error) {
        incoming.destroy()
        reject(error)
      }
    })
    outgoing.on('error', reject)
    outgoing.on('upgrade', (_incoming, socket) => {
      socket.destroy()
      reject(new Error('Protocol upgrades are unsupported'))
    })
    if (request.body) {
      pipeline(Readable.fromWeb(request.body), outgoing, error => { if (error) reject(error) })
    } else outgoing.end()
  })
}
