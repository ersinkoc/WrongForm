import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('restarts the long-running Compose services and leaves the setup steps alone', () => {
  const compose = readFileSync(new URL('../../deploy/docker-compose.yml', import.meta.url), 'utf8')
  const services = /^services:\n([\s\S]*?)^volumes:/mu.exec(compose)?.[1] ?? ''
  const restarting = services.split(/^ {2}(?=[a-z])/mu).filter(block => /^ {4}restart: unless-stopped$/mu.test(block))
    .map(block => block.slice(0, block.indexOf(':')))
  expect(restarting).toEqual(['postgres', 'app', 'renderer', 'clamav'])
})
