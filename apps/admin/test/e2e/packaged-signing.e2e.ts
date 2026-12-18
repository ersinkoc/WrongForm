import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium, expect } from '@playwright/test'
import type { withCompanyInstallation } from './company-installation.e2e.ts'

type Installation = Parameters<Parameters<typeof withCompanyInstallation>[0]>[0]
const signer = 'signing-pades'
const originalName = 'WrongForm packaged current certificate'
const expiredName = 'WrongForm packaged expired certificate'
const documentJob = v.object({ id: v.string().startsWith('doc_'), status: v.literal('queued') })

async function createCredentials(directory: string, password: string) {
  const openssl = (args: string[], input?: string) => execFileSync('openssl', args, {
    cwd: directory, input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 5000,
  })
  await writeFile(join(directory, 'index.txt'), '')
  await writeFile(join(directory, 'serial'), '01\n')
  await writeFile(join(directory, 'ca.cnf'), [
    '[ca]', 'default_ca=fixture', '[fixture]', 'database=index.txt', 'serial=serial', 'new_certs_dir=.',
    'default_md=sha256', 'policy=subject', '[subject]', 'commonName=supplied',
  ].join('\n'))
  openssl(['req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc', '-days', '1',
    '-subj', '/CN=' + originalName, '-keyout', 'key.pem', '-out', 'current.pem'])
  openssl(['req', '-new', '-key', 'key.pem', '-subj', '/CN=' + expiredName, '-out', 'request.pem'])
  openssl(['ca', '-config', 'ca.cnf', '-batch', '-selfsign', '-cert', 'current.pem', '-keyfile', 'key.pem',
    '-startdate', '20010101000000Z', '-enddate', '20010102000000Z', '-in', 'request.pem', '-out', 'expired.pem'])
  for (const name of ['current', 'expired']) {
    openssl(['pkcs12', '-export', '-inkey', 'key.pem', '-in', name + '.pem', '-out', name + '.p12', '-passout', 'stdin'], password + '\n')
  }
}

async function verifyReplacement(fixture: Installation, directory: string, password: string) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US' })
    await context.addCookies([...fixture.browserCookies])
    await context.addInitScript(() => localStorage.setItem('wrongform.language', 'en'))
    const page = await context.newPage()
    await page.goto(new URL('/admin/settings/plugins', fixture.origin).href)
    const details = page.getByRole('button', { name: 'Details · Local PDF Signing', exact: true })
    const dialog = page.getByRole('dialog')
    async function upload(name: 'Upload certificate' | 'Replace certificate', archive: string) {
      await details.click()
      await dialog.getByRole('button', { name, exact: true }).click()
      await dialog.getByLabel(/^PKCS#12 certificate/u).setInputFiles(join(directory, archive))
      await dialog.getByLabel(/^Certificate password/u).fill(password)
      const [response] = await Promise.all([
        page.waitForResponse(item => item.url().endsWith('/plugins/signing-pades/secrets/identity') && item.request().method() === 'PUT'),
        dialog.getByRole('button', { name: 'Save signing certificate' }).click(),
      ])
      return response.status()
    }

    const validUploadStatus = await upload('Upload certificate', 'current.p12')
    expect(validUploadStatus).toBe(204)
    await expect(dialog).toHaveCount(0)
    const expiredReplacementStatus = await upload('Replace certificate', 'expired.p12')
    expect(expiredReplacementStatus).toBe(422)
    await expect(dialog.getByRole('alert')).toHaveText('Check the certificate file, its validity dates, and the password.')
    return { validUploadStatus, expiredReplacementStatus }
  } finally { await browser.close() }
}

export async function checkPackagedSigning(fixture: Installation, formId: string, submissionId: string) {
  const { client, request } = fixture
  const plugin = await client.plugin(signer)
  expect(plugin.value.secrets.find(secret => secret.name === 'identity')?.configured).toBe(false)
  await client.updatePlugin(signer, { enabled: true }, plugin.etag)
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-packaged-identity-'))
  try {
    const password = randomUUID()
    await createCredentials(directory, password)
    const uploads = await verifyReplacement(fixture, directory, password)
    const template = await client.createDocumentTemplate({
      formId, name: 'Packaged signed PDF',
      definition: {
        paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
        styles: { fontFamily: 'serif', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
        header: [], footer: [], body: [{ type: 'text', content: { tr: 'İmzalı deneme belgesi' } }],
      },
      sign: { provider: signer + '/pades-local', reason: 'WrongForm packaged signing test' },
    }, randomUUID())
    const response = await request('/submissions/' + submissionId + '/documents', 'POST', { templateId: template.value.id }, undefined, {
      headers: { 'Idempotency-Key': randomUUID() },
    })
    expect(response.status).toBe(202)
    const { id } = documentJob.parse(await response.json())
    const signal = AbortSignal.timeout(20_000)
    await expect.poll(async () => (await client.responseDocumentJob(id, signal)).status, { timeout: 18_000 }).toBe('ready')
    const download = await client.downloadResponseDocument(id, signal)
    expect(download.headers.get('content-type')).toBe('application/pdf')
    const pdf = Buffer.from(await download.arrayBuffer())
    const signature = fixture.inspectPdfSignature(pdf)
    const originalCertificateSigned = signature.includes('Signer Certificate Common Name: ' + originalName)
    const popplerSignatureValid = signature.includes('Signature is Valid.') && signature.includes('Total document signed')
    expect(originalCertificateSigned).toBe(true)
    expect(popplerSignatureValid).toBe(true)
    return { ...uploads, originalCertificateSigned, popplerSignatureValid, documentSha256: createHash('sha256').update(pdf).digest('hex') }
  } finally { await rm(directory, { recursive: true, force: true }) }
}
