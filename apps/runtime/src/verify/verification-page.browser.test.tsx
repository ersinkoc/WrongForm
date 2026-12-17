import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { VerificationPage } from './verification-page.js'

const code = '1ABCDEFGHJ'
const sha256 = 'e78c6bdb2212480f01afb478341df7a2c1430d55d22613b4d4c0cae85cab18e8'
const record = {
  tenantName: 'Yıldız Atölyesi', formTitle: 'Başvuru belgesi', submissionNumber: 42, createdAt: '2026-03-20T14:00:00.000Z',
  sha256, status: 'valid',
}

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<VerificationPage code={code} language="tr" />))
  return { host, unmount() { root.unmount(); host.remove(); vi.unstubAllGlobals() } }
}

function chooseFile(host: HTMLElement, contents: string) {
  const input = host.querySelector('input[type="file"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('Missing PDF selector')
  const transfer = new DataTransfer()
  transfer.items.add(new File([contents], 'synthetic-respondent@example.test.pdf', { type: 'application/pdf' }))
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

test('sends only the local digest and displays matches, differences and revocation', async () => {
  const checks: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(init?.credentials).toBe('omit')
    if (url === '/api/public/v1/verify/' + code) return Response.json({ ...record, signatureRecordedAt: '2026-03-20T14:00:02.000Z' })
    expect(url).toBe('/api/public/v1/verify/' + code + '/check')
    expect(init?.method).toBe('POST')
    checks.push(JSON.parse(String(init?.body)))
    return Response.json(checks.length === 2 ? { matches: false, status: 'valid' }
      : { matches: true, status: checks.length === 3 ? 'revoked' : 'valid' })
  }))
  const view = mount()
  try {
    await expect.element(page.getByRole('heading', { name: record.formTitle })).toBeVisible()
    await expect.element(page.getByText('Geçerli belge', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Dijital imza kaydı', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Dijital imza kaydı', { exact: true }).element().parentElement?.querySelector('time') ??
      expect.unreachable('Expected the signing record time')).toHaveAttribute('datetime', '2026-03-20T14:00:02.000Z')
    await expect.element(page.getByText(sha256)).toBeVisible()
    const original = '%PDF-1.7\nSynthetic fixture\n%%EOF\n'
    chooseFile(view.host, 'invalid PDF')
    await expect.element(page.getByRole('status')).toHaveTextContent('32 MB veya daha küçük bir PDF seçin.')
    expect(checks).toEqual([])
    chooseFile(view.host, original)
    await expect.element(page.getByRole('status')).toHaveTextContent('Bu PDF, özgün belgeyle eşleşiyor.')
    expect(checks).toEqual([{ sha256 }])
    chooseFile(view.host, original + 'modified')
    await expect.element(page.getByRole('status')).toHaveTextContent('Bu PDF, özgün belgeyle eşleşmiyor.')
    expect(checks[1]).toEqual({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/u) })
    expect(checks[1]).not.toEqual(checks[0])
    chooseFile(view.host, original)
    await expect.element(page.getByRole('status')).toHaveTextContent('Bu PDF eşleşiyor ancak belge iptal edilmiş.')
    await expect.element(page.getByText('İptal edilmiş belge', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Dijital imza kaydı', { exact: true })).toBeVisible()
    expect(view.host.textContent).not.toContain('synthetic-respondent@example.test')
  } finally { view.unmount() }
})

test('omits the signing record for earlier documents', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json(record)))
  const view = mount()
  try {
    await expect.element(page.getByRole('heading', { name: record.formTitle })).toBeVisible()
    await expect.element(page.getByText('Dijital imza kaydı', { exact: true })).not.toBeInTheDocument()
  } finally { view.unmount() }
})

test('can retry a limited lookup and reports an unavailable code', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 })))
  const view = mount()
  try {
    await expect.element(page.getByRole('heading', { name: /Çok fazla doğrulama isteği/u })).toBeVisible()
    await page.getByRole('button', { name: 'Tekrar dene' }).click()
    await expect.element(page.getByRole('heading', { name: 'Belge bulunamadı' })).toBeVisible()
  } finally { view.unmount() }
})
