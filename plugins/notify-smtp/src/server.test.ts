import { expect, test, vi } from 'vitest'
import { smtpChannel } from './server.js'

const failure = vi.hoisted(() => ({
  send: vi.fn(async () => { throw new Error('private SMTP connection details') }),
  close: vi.fn(async () => {}),
}))

vi.mock('@oxog/mailer', () => ({
  Mailer: class TestMailer {
    on() { return this }
    send = failure.send
    close = failure.close
  },
}))

test('reports delivery failures without including message or connection data and releases the mailer', async () => {
  const context = { tenantId: null, signal: new AbortController().signal }
  const config = { url: 'smtp://user:private@example.test', from: 'sender@example.test' }
  const message = { template: 'magic-link', locale: 'tr-TR', data: { url: 'https://forms.example.test/sign-in' }, to: 'recipient@example.test' }
  await expect(smtpChannel.send(message, config, context))
    .rejects.toThrow(/^SMTP notification could not be delivered$/u)
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({ from: config.from, to: message.to,
    subject: 'WrongForm giriş bağlantısı', text: 'WrongForm hesabınıza giriş yapın.\n\nhttps://forms.example.test/sign-in' })
  expect(failure.close).toHaveBeenCalledTimes(1)
})
