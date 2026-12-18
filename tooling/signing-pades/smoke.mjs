import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { createHash, webcrypto, X509Certificate } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { argv, env, stdout } from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const [option, destination, ...extra] = argv.slice(2)
if (option !== undefined && (option !== '--artifacts' || !destination || extra.length)) {
  throw new Error('Usage: node tooling/signing-pades/smoke.mjs [--artifacts NEW_DIRECTORY]')
}
const { signPdf } = await import(new URL('../../plugins/signing-pades/dist/pdf-signature.js', import.meta.url).href)
const { createDetachedCadesSignature, validateSigningIdentity } = await import(new URL('../../plugins/signing-pades/dist/cades.js', import.meta.url).href)
const { readPkcs12Identity } = await import(new URL('../../plugins/signing-pades/dist/pkcs12.js', import.meta.url).href)
const require = createRequire(new URL('../../plugins/signing-pades/package.json', import.meta.url))
const { PDFDocument } = require('pdf-lib')
const document = await PDFDocument.create()
document.setTitle('WrongForm synthetic signature acceptance')
document.addPage([595, 842]).drawText('WrongForm PDF signature test', { x: 28, y: 792, size: 20 })
const source = await document.save({ useObjectStreams: false })
const directory = await mkdtemp(join(tmpdir(), 'wrongform-pades-proof-'))
const command = (file, args) => exec(file, args, { cwd: directory, timeout: 15_000, env: { ...env, LC_ALL: 'C' } })

async function timestampAuthority(keyOptions, hash) {
  await command('openssl', ['req', '-new', '-x509', ...keyOptions, '-noenc', '-days', '15',
    '-subj', '/CN=WrongForm synthetic timestamp authority',
    '-addext', 'extendedKeyUsage=critical,timeStamping', '-addext', 'keyUsage=critical,digitalSignature',
    '-keyout', 'timestamp-key.pem', '-out', 'timestamp-cert.pem'])
  await command('openssl', ['x509', '-in', 'timestamp-cert.pem', '-outform', 'DER', '-out', 'timestamp-cert.der'])
  await writeFile(join(directory, 'timestamp-serial'), '01\n')
  await writeFile(join(directory, 'timestamp.cnf'), [
    '[ tsa ]', 'default_tsa=fixture', '[ fixture ]', 'serial=timestamp-serial',
    'signer_cert=timestamp-cert.pem', 'signer_key=timestamp-key.pem', 'certs=timestamp-cert.pem', `signer_digest=${hash}`,
    'default_policy=1.3.6.1.4.1.55555.1', 'digests=sha256', 'accuracy=secs:1', 'clock_precision_digits=3',
    'ordering=no', 'tsa_name=yes', 'ess_cert_id_chain=no', 'ess_cert_id_alg=sha256',
  ].join('\n') + '\n')
  return {
    certificate: await readFile(join(directory, 'timestamp-cert.der')),
    async reply(request) {
      await writeFile(join(directory, 'timestamp.tsq'), request)
      await command('openssl', ['ts', '-reply', '-config', 'timestamp.cnf', '-queryfile', 'timestamp.tsq', '-out', 'timestamp.tsr'])
      await command('openssl', ['ts', '-verify', '-queryfile', 'timestamp.tsq', '-in', 'timestamp.tsr', '-CAfile', 'timestamp-cert.pem'])
      await command('openssl', ['ts', '-reply', '-in', 'timestamp.tsr', '-token_out', '-out', 'timestamp.der'])
      return readFile(join(directory, 'timestamp.tsr'))
    },
  }
}

async function checkSignature(keyOptions, algorithm, label, authority) {
  await command('openssl', ['req', '-new', '-x509', ...keyOptions, '-noenc', '-days', '15',
    '-subj', '/CN=WrongForm synthetic signing fixture', '-keyout', 'fixture-key.pem', '-out', 'fixture-cert.pem'])
  const password = 'Test PKCS12 – ö'
  const pfxArgs = ['pkcs12', '-export', '-inkey', 'fixture-key.pem', '-in', 'fixture-cert.pem',
    '-passout', 'pass:' + password]
  if (algorithm.name === 'RSASSA-PKCS1-v1_5') {
    await command('openssl', ['req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-noenc', '-days', '15', '-subj', '/CN=WrongForm synthetic additional certificate',
      '-keyout', 'extra-key.pem', '-out', 'extra-cert.pem'])
    pfxArgs.push('-certfile', 'extra-cert.pem')
  }
  await command('openssl', [...pfxArgs, '-out', 'fixture.p12'])
  const archive = await readFile(join(directory, 'fixture.p12'))
  const signal = globalThis.AbortSignal.timeout(10_000)
  const identity = await readPkcs12Identity(archive, password, signal)
  assert.equal(identity.privateKey.extractable, false)
  const certificate = new X509Certificate(identity.certificate)
  await validateSigningIdentity(identity, certificate.validFromDate, signal)
  await validateSigningIdentity(identity, certificate.validToDate, signal)
  await assert.rejects(validateSigningIdentity(identity, new Date(certificate.validFromDate.getTime() - 1), signal), /outside its validity period/u)
  await assert.rejects(validateSigningIdentity(identity, new Date(certificate.validToDate.getTime() + 1), signal), /outside its validity period/u)
  if (algorithm.name === 'RSASSA-PKCS1-v1_5') {
    assert.equal(identity.chain.length, 1)
    await assert.rejects(readPkcs12Identity(archive, 'Wrong password', signal), /integrity check failed/u)
    const changedArchive = Buffer.from(archive)
    changedArchive[changedArchive.length >> 1] ^= 1
    await assert.rejects(readPkcs12Identity(changedArchive, password, signal), /integrity check failed/u)
    await command('openssl', [...pfxArgs, '-nomac', '-out', 'without-mac.p12'])
    await assert.rejects(readPkcs12Identity(await readFile(join(directory, 'without-mac.p12')), password, signal), /requires an integrity MAC/u)
  }
  let documentRanges
  let cmsVerification
  const signedAt = new Date()
  const signed = await signPdf(source, {
    reason: 'Publication approved', signedAt, visible: { page: 1, rect: { xPt: 28, yPt: 30, wPt: 118, hPt: 32 } },
  }, async ranges => {
    documentRanges = ranges
    await writeFile(join(directory, 'content.bin'), Buffer.concat(ranges))
    const cms = await createDetachedCadesSignature(ranges, identity, signal, authority, signedAt)
    await writeFile(join(directory, 'fixture.der'), cms)
    cmsVerification = await command('openssl', ['cms', '-verify', '-binary', '-cades', '-inform', 'DER', '-in', 'fixture.der', '-content', 'content.bin',
      '-CAfile', 'fixture-cert.pem', '-out', 'verified.bin'])
    const attributes = await command('openssl', ['cms', '-cmsout', '-print', '-inform', 'DER', '-in', 'fixture.der'])
    assert.match(attributes.stdout, /signingCertificateV2/u)
    if (authority) {
      assert.match(attributes.stdout, /timeStampToken/u)
      assert.ok(Buffer.from(cms).includes(await readFile(join(directory, 'timestamp.der'))), 'Expected the independently verified timestamp token')
    } else {
      assert.doesNotMatch(attributes.stdout, /signingTime|timeStampToken/u)
    }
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
    const wrongIdentity = { ...identity, privateKey: wrongKey.privateKey }
    await assert.rejects(validateSigningIdentity(wrongIdentity, signedAt, signal), /does not match the signing certificate/u)
    await assert.rejects(createDetachedCadesSignature([source, new Uint8Array()], wrongIdentity, signal),
      /does not match the signing certificate/u)
  }
  if (authority && algorithm.name === 'RSASSA-PKCS1-v1_5') {
    const response = await readFile(join(directory, 'timestamp.tsr'))
    await assert.rejects(createDetachedCadesSignature(documentRanges, identity, signal, { ...authority, reply: async () => response }),
      /Invalid timestamp nonce/u)
    await assert.rejects(createDetachedCadesSignature([source, new Uint8Array()], identity, signal, { ...authority, reply: async () => response }),
      /Invalid timestamp imprint/u)
    await assert.rejects(createDetachedCadesSignature(documentRanges, identity, signal, { ...authority, certificate: identity.certificate }),
      /Invalid timestamp pinned signer certificate/u)
    await assert.rejects(createDetachedCadesSignature(documentRanges, identity, signal, { ...authority, async reply(request) {
      const damaged = await authority.reply(request)
      damaged[damaged.length - 1] ^= 1
      return damaged
    } }), /Invalid timestamp CMS signature/u)
  }
  stdout.write(`${label}: OpenSSL and Poppler verified the PDF${authority ? ' with its embedded timestamp' : ''}.\n`)
  return {
    signed, modified, certificate: identity.certificate, timestampCertificate: authority?.certificate,
    cmsVerification: cmsVerification.stderr.trim(), validPdfsig: verified.stdout.trim(), modifiedPdfsig: tampered.stdout.trim(),
  }
}

async function writeEvidence(destination, samples) {
  const { stdout: commit } = await exec('git', ['rev-parse', 'HEAD'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)), timeout: 5_000,
  })
  const openssl = await command('openssl', ['version'])
  const pdfsig = await command('pdfsig', ['-v'])
  const output = resolve(destination)
  await mkdir(output, { mode: 0o700 })
  const results = []
  for (const { profile, name, sample } of samples) {
    const outputs = [
      [name + '.pdf', sample.signed],
      [name + '-modified.pdf', sample.modified],
      [name + '-signer.cer', sample.certificate],
    ]
    if (sample.timestampCertificate) outputs.push([name + '-timestamp-authority.cer', sample.timestampCertificate])
    const files = []
    for (const [file, bytes] of outputs) {
      await writeFile(join(output, file), bytes, { flag: 'wx' })
      files.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') })
    }
    results.push({ profile, files, opensslCms: sample.cmsVerification, pdfsig: { signed: sample.validPdfsig, modified: sample.modifiedPdfsig } })
  }
  const manifest = {
    version: 1, commit: commit.trim(), generatedAt: new Date().toISOString(),
    ...(env.GITHUB_RUN_ID && { ciRunId: Number(env.GITHUB_RUN_ID) }),
    tools: { openssl: openssl.stdout.trim(), pdfsig: (pdfsig.stderr || pdfsig.stdout).split('\n')[0] },
    samples: results,
  }
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  stdout.write(`PAdES evidence written to ${output}\n`)
}

try {
  const ecOptions = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1']
  const rsaOptions = ['-newkey', 'rsa:2048']
  const rsaAlgorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const basic = await checkSignature(rsaOptions, rsaAlgorithm, 'RSA-2048 B-B')
  const timestamped = await checkSignature(rsaOptions, rsaAlgorithm, 'RSA-2048 B-T',
    await timestampAuthority(['-newkey', 'rsa:2048'], 'sha384'))
  for (const [curve, opensslCurve] of [['P-256', 'prime256v1'], ['P-384', 'secp384r1'], ['P-521', 'secp521r1']]) {
    await checkSignature(['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:' + opensslCurve], { name: 'ECDSA', namedCurve: curve }, 'ECDSA ' + curve,
      curve === 'P-256' ? await timestampAuthority(ecOptions, 'sha256') : undefined)
  }
  if (destination) {
    await writeEvidence(destination, [
      { profile: 'PAdES-B-B', name: 'rsa-bb', sample: basic },
      { profile: 'PAdES-B-T', name: 'rsa-bt', sample: timestamped },
    ])
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
