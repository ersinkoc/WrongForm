# ADR 1403 — Version the document signing policy

Status: Accepted

## Context

Signing must use the template version queued for rendering. The file hash must attest to the final stored bytes.

## Decision

Store an optional signing policy on each managed PDF template version. It names an enabled signing provider and a reason, with an optional page and rectangle in PDF points. Publishing a new version can preserve, set or clear the policy.

Resolve the current tenant installation at render time and use its tenant configuration. Run ordinary PDF hooks before the signer. Recheck the selected provider before storing the signed output and compute the document hash from that output. Fail the job if signing is required and the provider or its output is invalid.

## Consequences

Existing template versions retain their original behavior. Signers can be tested independently of template publication and the document queue. Public verification continues to use the file hash.

[ETSI PAdES baseline signatures](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf)
