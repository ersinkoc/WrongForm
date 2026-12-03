import { Buffer } from 'node:buffer'
import { stdout } from 'node:process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'

createServer({ key: readFileSync('/receiver/key.pem'), cert: readFileSync('/receiver/cert.pem') }, async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/events') {
    response.writeHead(404).end()
    return
  }
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  stdout.write(JSON.stringify({
    body: Buffer.concat(chunks).toString('utf8'),
    timestamp: request.headers['wf-timestamp'],
    signature: request.headers['wf-signature'],
    webhook: request.headers['wf-webhook-id'],
  }) + '\n')
  response.writeHead(204).end()
}).listen(9443, '0.0.0.0')
