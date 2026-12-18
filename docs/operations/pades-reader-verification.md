# PAdES reader verification

Download **wrongform-pades-evidence** from the candidate's main CI run. The artifact includes RSA B-B and B-T examples, altered comparison PDFs, synthetic public certificates, and a manifest with the candidate SHA, file digests and automated verifier output.

## Generate evidence locally

With OpenSSL 3 and Poppler installed, run the following from the repository root.

```sh
pnpm --filter @wrongform/plugin-signing-pades build
evidence_base=$(mktemp -d)
node tooling/signing-pades/smoke.mjs --artifacts "$evidence_base/evidence"
```

The command writes to a new directory after the automated checks pass. It exports public certificates and PDFs. The manifest identifies the checked-out commit. Use a clean checkout when collecting release evidence.

## Verify the downloaded package

Use the SHA and CI run ID from the candidate report to check the downloaded
files before opening them in Reader. The command checks the two profiles,
verifier output and the seven file digests.

```sh
node tooling/release/pades-evidence.ts ./pades-evidence "$candidate" "$run_id"
```

For a locally generated package, omit the run ID and use the checkout's exact
commit SHA.

## Validate in Adobe Acrobat Reader

1. Open the verified exemplars in a disposable Reader profile. Compare the synthetic certificate fingerprints shown by Reader to the corresponding public certificates before adding fixture trust to that profile. [Adobe certificate import](https://helpx.adobe.com/uk/acrobat/desktop/protect-documents/encrypt-with-certificates/import-via-digital-sign.html)
2. Validate `rsa-bb.pdf` in the Signatures panel. Record signature integrity, signer certificate validation and the visible signature appearance.
3. Validate `rsa-bt.pdf` the same way. Record timestamp validation and the timestamp authority certificate. Run this check while the synthetic certificates are valid. [Adobe signature and timestamp validation](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/manage-digital-signatures/validate-digital-sign.html)
4. Open the two corresponding `-modified.pdf` files and confirm that Reader reports a document integrity failure.
5. Record the results in a separate JSON file and verify it against the package as described below.

## Verify the Reader review record

Record the Reader and OS versions and the UTC time when you completed the review. Use the full candidate SHA, numeric CI run ID and the SHA-256 of the downloaded `manifest.json`. Copy the SHA-256 certificate fingerprints observed in Reader. The verifier accepts 64 hexadecimal digits, with or without colon separators. Set a check to `false` if it failed.

```json
{
  "version": 1,
  "commit": "<candidate SHA>",
  "ciRunId": 123,
  "manifestSha256": "<manifest SHA-256>",
  "reviewedAt": "2026-12-18T14:00:00.000Z",
  "readerVersion": "<Acrobat Reader version>",
  "os": "<OS and version>",
  "bb": {
    "signerFingerprintSha256": "<B-B signer SHA-256>",
    "signatureValid": true,
    "signerTrusted": true,
    "appearanceVisible": true,
    "modifiedRejected": true
  },
  "bt": {
    "signerFingerprintSha256": "<B-T signer SHA-256>",
    "signatureValid": true,
    "signerTrusted": true,
    "appearanceVisible": true,
    "modifiedRejected": true,
    "timestampValid": true,
    "timestampAuthorityFingerprintSha256": "<timestamp authority SHA-256>"
  }
}
```

Save the review outside the artifact directory. Keep both the review record and the verifier output with the release evidence.

```sh
node tooling/release/pades-evidence.ts ./pades-evidence "$candidate" "$run_id" ./reader-review.json > ./reader-review-verification.json
```

The verifier checks the artifact bytes and the completeness and consistency of the operator's observations. The recorded review time must fall within the validity intervals of both signer certificates and the timestamp authority certificate. The live Reader review is a separate release check from the automated OpenSSL and Poppler validation.
