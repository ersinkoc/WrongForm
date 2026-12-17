import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { createPrivateKey, webcrypto, X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env, stdout } from 'node:process'
import { URL } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const { signPdf } = await import(new URL('../../plugins/signing-pades/dist/pdf-signature.js', import.meta.url).href)
const { createDetachedCadesSignature } = await import(new URL('../../plugins/signing-pades/dist/cades.js', import.meta.url).href)
const directory = await mkdtemp(join(tmpdir(), 'wrongform-pades-proof-'))
const command = (file, args) => exec(file, args, { cwd: directory, timeout: 15_000, env: { ...env, LC_ALL: 'C' } })
const source = Buffer.from('%PDF-1.7\n' +
  '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R /Size 4 >>\n%%EOF\n')

async function checkSignature(keyOptions, algorithm, label) {
  await command('openssl', ['req', '-new', '-x509', ...keyOptions, '-noenc', '-days', '1',
    '-subj', '/CN=WrongForm synthetic signing fixture', '-keyout', 'fixture-key.pem', '-out', 'fixture-cert.pem'])
  const certificate = new X509Certificate(await readFile(join(directory, 'fixture-cert.pem'))).raw
  const pkcs8 = createPrivateKey(await readFile(join(directory, 'fixture-key.pem'))).export({ type: 'pkcs8', format: 'der' })
  const privateKey = await webcrypto.subtle.importKey('pkcs8', pkcs8, algorithm, false, ['sign'])
  pkcs8.fill(0)
  const signal = globalThis.AbortSignal.timeout(10_000)
  const signed = await signPdf(source, {
    reason: 'Publication approved', signedAt: new Date(), visible: { page: 1, rect: { xPt: 28, yPt: 30, wPt: 118, hPt: 32 } },
  }, async ranges => {
    await writeFile(join(directory, 'content.bin'), Buffer.concat(ranges))
    const cms = await createDetachedCadesSignature(ranges, { certificate, privateKey }, signal)
    await writeFile(join(directory, 'fixture.der'), cms)
    await command('openssl', ['cms', '-verify', '-binary', '-cades', '-inform', 'DER', '-in', 'fixture.der', '-content', 'content.bin',
      '-CAfile', 'fixture-cert.pem', '-out', 'verified.bin'])
    const attributes = await command('openssl', ['cms', '-cmsout', '-print', '-inform', 'DER', '-in', 'fixture.der'])
    assert.match(attributes.stdout, /signingCertificateV2/u)
    assert.doesNotMatch(attributes.stdout, /signingTime/u)
    return cms
  })
  await writeFile(join(directory, 'signed.pdf'), signed)
  const verified = await command('pdfsig', ['-nocert', '-no-ocsp', 'signed.pdf'])
  assert.match(verified.stdout, /ETSI.CAdES.detached/u)
  assert.match(verified.stdout, /Total document signed/u)
  assert.match(verified.stdout, /Signature is Valid/u)

  const modified = Buffer.from(signed)
  const reasonMarker = Buffer.from('/Reason <FEFF')
  const reason = modified.indexOf(reasonMarker)
  assert.notEqual(reason, -1, 'Expected the signed PDF reason')
  const offset = reason + reasonMarker.length + 3
  modified[offset] = modified[offset] === 0x31 ? 0x32 : 0x31
  await writeFile(join(directory, 'modified.pdf'), modified)
  const tampered = await command('pdfsig', ['-nocert', '-no-ocsp', 'modified.pdf']).catch(error => {
    if (error.code === 1 && typeof error.stdout === 'string') return error
    throw error
  })
  assert.match(tampered.stdout, /Digest Mismatch|Signature is Invalid/u)
  if (algorithm.name === 'ECDSA') {
    const wrongKey = await webcrypto.subtle.generateKey(algorithm, false, ['sign', 'verify'])
    await assert.rejects(createDetachedCadesSignature([source, new Uint8Array()], { certificate, privateKey: wrongKey.privateKey }, signal),
      /does not match the signing certificate/u)
  }
  stdout.write(`${label}: OpenSSL verified the CMS, and Poppler detected modified PDF content.\n`)
}

try {
  await checkSignature(['-newkey', 'rsa:2048'], { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, 'RSA-2048')
  for (const [curve, opensslCurve] of [['P-256', 'prime256v1'], ['P-384', 'secp384r1'], ['P-521', 'secp521r1']]) {
    await checkSignature(['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:' + opensslCurve], { name: 'ECDSA', namedCurve: curve }, 'ECDSA ' + curve)
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
