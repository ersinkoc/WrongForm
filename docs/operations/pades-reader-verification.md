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

## Validate in Adobe Acrobat Reader

1. Verify the artifact's commit and file digests. Open the exemplars in a disposable Reader profile. Compare the synthetic certificate fingerprints shown by Reader to the corresponding public certificates before adding fixture trust to that profile. [Adobe certificate import](https://helpx.adobe.com/uk/acrobat/desktop/protect-documents/encrypt-with-certificates/import-via-digital-sign.html)
2. Validate `rsa-bb.pdf` in the Signatures panel. Record signature integrity, signer certificate validation and the visible signature appearance.
3. Validate `rsa-bt.pdf` the same way. Record timestamp validation and the timestamp authority certificate. Run this check while the synthetic certificates are valid. [Adobe signature and timestamp validation](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/manage-digital-signatures/validate-digital-sign.html)
4. Open the two corresponding `-modified.pdf` files and confirm that Reader reports a document integrity failure.
5. Attach the Reader version, OS, candidate SHA and validation results to the release evidence.
