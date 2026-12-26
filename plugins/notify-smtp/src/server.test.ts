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
  vi.clearAllMocks()
  const context = { tenantId: null, signal: new AbortController().signal }
  const config = { url: 'smtp://user:private@example.test', from: 'sender@example.test' }
  const message = { template: 'magic-link', locale: 'tr-TR', data: { url: 'https://forms.example.test/sign-in' }, to: 'recipient@example.test' }
  await expect(smtpChannel.send(message, config, context))
    .rejects.toThrow(/^SMTP notification could not be delivered$/u)
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({ from: config.from, to: message.to,
    subject: 'WrongForm giriş bağlantısı',
    text: 'WrongForm hesabınıza giriş yapın.\n\nhttps://forms.example.test/sign-in',
    html: '<p>WrongForm hesabınıza giriş yapın.</p><p><a href="https://forms.example.test/sign-in">Giriş yap</a></p>',
  })
  expect(failure.close).toHaveBeenCalledTimes(1)
})

test('escapes invitation data in the HTML email while preserving the plaintext link', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/invite?source=mail&region=en'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({
    template: 'invite', locale: 'en-US', data: { url, tenantName: 'Rain & <Sun>' }, to: 'recipient@example.test',
  }, config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()

  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'Your WrongForm invitation',
    text: `You were invited to join Rain & <Sun>.\n\n${url}`,
    html: '<p>You were invited to join Rain &amp; &lt;Sun&gt;.</p><p><a href="https://forms.example.test/invite?source=mail&amp;region=en">Accept invitation</a></p>',
  })
})

test('describes the password recovery link and its initiating browser in the selected language', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/admin/login?recovery=email#fixture'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({ template: 'password-recovery', locale: 'tr', data: { url }, to: 'recipient@example.test' },
    config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'WrongForm parola yenileme bağlantısı',
    text: `Bu bağlantıyı isteği başlattığınız tarayıcıda beş dakika içinde açın.\n\n${url}`,
    html: `<p>Bu bağlantıyı isteği başlattığınız tarayıcıda beş dakika içinde açın.</p><p><a href="${url}">Parolayı yenile</a></p>`,
  })
})

test('tells the account holder about a factor reset in the selected language', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/admin/login'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  for (const locale of ['tr', 'en']) await expect(smtpChannel.send({ template: 'factors-reset', locale, data: { url }, to: 'recipient@example.test' },
    config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()
  expect(failure.send.mock.calls).toEqual([
    [expect.objectContaining({ subject: 'WrongForm ikinci adımınız sıfırlandı', text: expect.stringContaining('Bunu siz istemediyseniz') })],
    [expect.objectContaining({ subject: 'Your WrongForm second step was reset', text: expect.stringContaining('If you did not ask for this') })],
  ])
})

test('escapes an endpoint name in the owner pause notice', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/admin/settings/webhooks?endpoint=fixture'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({
    template: 'webhook-disabled', locale: 'tr-TR', data: { url, name: '<Finance>' }, to: 'recipient@example.test',
  }, config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'Bir webhook durduruldu',
    text: `“<Finance>” uç noktası art arda on teslim tamamlanamadığı için durduruldu.\n\n${url}`,
    html: `<p>“&lt;Finance&gt;” uç noktası art arda on teslim tamamlanamadığı için durduruldu.</p><p><a href="${url}">Webhook ayarları</a></p>`,
  })
})

test('renders a localized personal form link with an escaped title', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/l/example'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({
    template: 'form-link', locale: 'tr-TR', data: { url, formTitle: 'Talep & <ek>' }, to: 'recipient@example.test',
  }, config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()

  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'Form bağlantınız',
    text: `Talep & <ek> formunu bu bağlantıdan doldurabilirsiniz.\n\n${url}`,
    html: '<p>Talep &amp; &lt;ek&gt; formunu bu bağlantıdan doldurabilirsiniz.</p><p><a href="https://forms.example.test/l/example">Formu aç</a></p>',
  })
})

test('renders a localized resume link without disclosing any form answers', async () => {
  vi.clearAllMocks()
  const url = 'https://forms.example.test/r/sample'
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({
    template: 'form-resume', locale: 'tr-TR', data: { url }, to: 'recipient@example.test',
  }, config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()

  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'Forma devam bağlantınız',
    text: `Kaydettiğiniz yanıtlara dönmek için bağlantıyı açın.\n\n${url}`,
    html: '<p>Kaydettiğiniz yanıtlara dönmek için bağlantıyı açın.</p><p><a href="https://forms.example.test/r/sample">Forma devam et</a></p>',
  })
})

test('renders a localized contact code including its leading zero', async () => {
  vi.clearAllMocks()
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  await expect(smtpChannel.send({
    template: 'form-verification-code', locale: 'tr-TR', data: { code: '042802' }, to: 'recipient@example.test',
  }, config, { tenantId: null, signal: new AbortController().signal })).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({
    from: config.from, to: 'recipient@example.test', subject: 'Form doğrulama kodunuz',
    text: 'Formdaki iletişim adresinizi doğrulamak için bu kodu kullanın.\n\n042802',
    html: '<p>Formdaki iletişim adresinizi doğrulamak için bu kodu kullanın.</p><p><strong>042802</strong></p>',
  })
})

test.each(['form-receipt', 'export-ready', 'form-correction', 'workflow-approval', 'workflow-member', 'workflow-digest', 'workflow-respondent-status'])('passes prepared %s content to SMTP with a single-line subject', async template => {
  vi.clearAllMocks()
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  const context = { tenantId: 'tnt_fixture', signal: new AbortController().signal }
  const content = { subject: 'Yanıtınız alındı', text: 'Yanıt numarası: 3', html: '<p>Yanıt numarası: 3</p>' }
  const message = { template, locale: 'tr-TR', data: {}, to: 'recipient@example.test', content }
  await expect(smtpChannel.send({ ...message, content: { ...content, subject: 'Satır\r\nBaşlık' } }, config, context)).rejects.toThrow()
  expect(failure.send).not.toHaveBeenCalled()
  await expect(smtpChannel.send(message, config, context)).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({ from: config.from, to: message.to, ...content })
})


test('adds a prepared PDF to the receipt MIME payload and rejects unsafe names', async () => {
  vi.clearAllMocks()
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  const context = { tenantId: 'tnt_fixture', signal: new AbortController().signal }
  const content = { subject: 'Yanıtınız alındı', text: 'Yanıt numarası: 3', html: '<p>Yanıt numarası: 3</p>' }
  const message = { template: 'form-receipt', locale: 'tr-TR', data: {}, to: 'recipient@example.test', content }
  const bytes = new TextEncoder().encode('%PDF-1.7\nReceipt fixture\n%%EOF\n')
  const fileId = 'fil_' + '1'.repeat(26)
  const pdf = { filename: 'basvuru-3.pdf', bytes }
  await expect(smtpChannel.send({ ...message, attachments: [{ fileId, pdf }] }, config, context)).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({ from: config.from, to: message.to, ...content,
    attachments: [{ filename: pdf.filename, content: Buffer.from(bytes), contentType: 'application/pdf', contentDisposition: 'attachment' }],
  })
  failure.send.mockClear()
  await expect(smtpChannel.send({ ...message, attachments: [{ fileId, pdf: { ...pdf, filename: 'document.pdf\r\nBcc: other@example.test' } }] },
    config, context)).rejects.toThrow()
  await expect(smtpChannel.send({ ...message, attachments: [{ fileId, pdf: { ...pdf, bytes: new Uint8Array(8 * 1024 * 1024 + 1) } }] },
    config, context)).rejects.toThrow()
  expect(failure.send).not.toHaveBeenCalled()
})

test('accepts one bounded prepared PDF for a dashboard report and rejects it on other templates', async () => {
  vi.clearAllMocks()
  const config = { url: 'smtp://mail.example.test', from: 'sender@example.test' }
  const context = { tenantId: 'tnt_fixture', signal: new AbortController().signal }
  const content = { subject: 'Dashboard report', text: 'Open the dashboard', html: '<p>Open the dashboard</p>' }
  const preparedPdf = { filename: 'dashboard-report-2026-03-16.pdf', bytes: new TextEncoder().encode('%PDF-1.7\n%%EOF') }
  const message = { template: 'dashboard-report', locale: 'en', data: {}, to: 'recipient@example.test', content, preparedPdf }
  await expect(smtpChannel.send({ ...message, template: 'export-ready' }, config, context)).rejects.toThrow()
  await expect(smtpChannel.send({ ...message, preparedPdf: { ...preparedPdf, bytes: Uint8Array.of(0) } }, config, context)).rejects.toThrow()
  expect(failure.send).not.toHaveBeenCalled()
  await expect(smtpChannel.send(message, config, context)).rejects.toThrow()
  expect(failure.send).toHaveBeenCalledExactlyOnceWith({ from: config.from, to: message.to, ...content,
    attachments: [{ filename: preparedPdf.filename, content: Buffer.from(preparedPdf.bytes),
      contentType: 'application/pdf', contentDisposition: 'attachment' }],
  })
})

test('stops waiting for an unresponsive mail server when the job is cancelled', async () => {
  vi.clearAllMocks()
  failure.send.mockImplementationOnce(() => new Promise<never>(() => {}))
  failure.close.mockImplementationOnce(() => new Promise<never>(() => {}))
  const controller = new AbortController()
  const sending = smtpChannel.send({ template: 'magic-link', locale: 'en', data: { url: 'https://forms.example.test/sign-in' }, to: 'recipient@example.test' },
    { url: 'smtp://mail.example.test', from: 'sender@example.test' }, { tenantId: null, signal: controller.signal })
  await vi.waitFor(() => expect(failure.send).toHaveBeenCalled())
  controller.abort(new Error('worker is stopping'))
  await expect(sending).rejects.toThrow('worker is stopping')
  expect(failure.close).toHaveBeenCalledTimes(1)
})
