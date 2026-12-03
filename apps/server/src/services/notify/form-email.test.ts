import { expect, test } from 'vitest'
import { createFormEmailRenderer } from './form-email.js'

test('renders a branded Turkish receipt with a single-line subject and escaped answers', async () => {
  const render = await createFormEmailRenderer()
  const recipient = render({
    template: 'form-receipt', locale: 'tr-TR', number: 12, formTitle: 'Talep & <ek>\r\nYeni',
    brand: { name: 'Yıldız & Oğlu', primary: '#3224cc', logoUrl: 'https://forms.example.test/logo.png?v=1&size=2' },
    answers: [{ label: 'Not', value: '<dosya> & yazı' }],
  })
  expect(recipient.subject).toBe('Talep & <ek> Yeni · Yanıtınız alındı')
  expect(recipient.text).toContain('Yanıt numarası: 12')
  expect(recipient.text).toContain('Not: <dosya> & yazı')
  expect(recipient.html).toContain('Yıldız &amp; Oğlu')
  expect(recipient.html).toContain('border-top:4px solid #3224cc')
  expect(recipient.html).toContain('src="https:&#x2F;&#x2F;forms.example.test&#x2F;logo.png?v&#x3D;1&amp;size&#x3D;2"')
  expect(recipient.html).toContain('&lt;dosya&gt; &amp; yazı')
  expect(recipient.html).not.toContain('<dosya>')
})

test('renders a team notification with an escaped inbox link and English fallback', async () => {
  const render = await createFormEmailRenderer()
  const message = render({
    template: 'form-team', locale: 'de-DE', number: 2, formTitle: 'Approvals',
    brand: { name: 'Paperwork Studio' }, inboxUrl: 'https://forms.example.test/admin/forms/approvals/submissions?a=1&b=2',
  })
  expect(message.subject).toBe('Approvals · New response #2')
  expect(message.text).toContain('https://forms.example.test/admin/forms/approvals/submissions?a=1&b=2')
  expect(message.html).toContain('href="https:&#x2F;&#x2F;forms.example.test&#x2F;admin&#x2F;forms&#x2F;approvals&#x2F;submissions?a&#x3D;1&amp;b&#x3D;2"')
  expect(message.html).not.toContain('<img')
})

test('renders an export notice with a localized history link and no signed download', async () => {
  const render = await createFormEmailRenderer()
  const message = render({ template: 'export-ready', locale: 'tr-TR', formTitle: 'Talep & <ek>', brand: { name: 'Ekibim' },
    inboxUrl: 'https://forms.example.test/admin/forms/form/submissions?export=fixture' })
  expect(message.subject).toBe('Talep & <ek> · Dışa aktarma hazır')
  expect(message.text).toContain('https://forms.example.test/admin/forms/form/submissions?export=fixture')
  expect(message.html).toContain('Talep &amp; &lt;ek&gt;')
  expect(message.html).not.toContain('sig=')
})

test('renders a Turkish correction message with a scoped edit link', async () => {
  const render = await createFormEmailRenderer()
  const editUrl = 'https://forms.example.test/e/demo-correction'
  const message = render({ template: 'form-correction', locale: 'tr-TR', number: 12, formTitle: 'Talep & <ek>',
    brand: { name: 'Ekibim' }, editUrl })
  expect(message.subject).toBe('Talep & <ek> · Yanıtınız için düzeltme istendi')
  expect(message.text).toContain(editUrl)
  expect(message.html).toContain('Talep &amp; &lt;ek&gt;')
  expect(message.html).toContain('href="https:&#x2F;&#x2F;forms.example.test&#x2F;e&#x2F;demo-correction"')
})
