# ADR 1561 — Check the local PDF signing certificate window

Status: Accepted

## Context

A PKCS#12 archive can contain a matching key and certificate even when
that certificate cannot be used at the current time. A stored certificate
can also expire between upload and a document job.

## Decision

Require the local PAdES signer certificate's X.509 validity window to
contain the server's UTC time when accepting a replacement and the
document's recorded signing time when signing. Accept both X.509 time
encodings and include both boundaries, as specified in
[RFC 5280 §4.1.2.5](https://www.rfc-editor.org/rfc/rfc5280.html#section-4.1.2.5).
Reject malformed or reversed validity windows.
Before saving, verify a local signature with the certificate's public key
and apply the existing signature algorithm and chain-size constraints.

## Consequences

Rejected replacements preserve the active credential. A job whose
signer certificate is outside its validity window fails before publishing
an output. Previously issued documents remain available.
