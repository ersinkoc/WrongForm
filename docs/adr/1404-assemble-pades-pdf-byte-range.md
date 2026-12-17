# ADR 1404 — Assemble the PAdES PDF byte range

Status: Accepted

## Context

A detached CMS signer needs the exact PDF revision bytes and a fixed space for its signature value.

## Decision

Use the existing PDF library to create one AcroForm signature widget and an ETSI CAdES signature dictionary. Reserve the contents and replace fixed-width byte-range placeholders before calling the detached CMS signer. The two ranges cover the complete revision outside the reserved contents string. Insert the DER into that slot without changing the length of the revision.

For visible signatures, add a printable appearance within the selected page's crop box. Reject existing signatures since resaving the PDF would invalidate their original byte ranges.

## Consequences

The PDF assembly can be verified with a synthetic certificate independently of how the installed signing provider obtains its credentials. The credential adapter remains responsible for creating the detached CMS.

Run `pnpm --filter @wrongform/plugin-signing-pades build` then `node tooling/signing-pades/smoke.mjs` with OpenSSL 3.5 and Poppler to verify a synthetic signed PDF and reject modified content.

[ETSI EN 319 142-1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf)
