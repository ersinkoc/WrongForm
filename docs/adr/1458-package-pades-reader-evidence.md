# ADR 1458 — Package PAdES reader evidence

Status: Accepted

## Context

The PAdES smoke test checks signature integrity with OpenSSL and Poppler. Its temporary files are removed before an independent Acrobat Reader check can use the same PDF bytes.

## Decision

Allow the smoke test to export an evidence directory after all automated checks pass. Include valid B-B and B-T examples, altered comparison copies, and the synthetic public certificates. Record candidate commit, file hashes, signature profile, and automated verifier output in a manifest. Publish the evidence from the existing PostgreSQL CI job.

## Consequences

The evidence contains no signing keys or PKCS#12 archives. Acrobat Reader validation remains a separate acceptance step against the matching candidate artifact.

[Acrobat signature validation](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/manage-digital-signatures/validate-digital-sign.html)
