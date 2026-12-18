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
5. Attach the Reader version, OS, candidate SHA and validation results to the release evidence.
