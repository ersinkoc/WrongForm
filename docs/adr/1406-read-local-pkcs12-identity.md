# ADR 1406 — Read a local PKCS#12 signing identity

Status: Accepted

## Context

The local signer needs the signing key and certificate from a password-protected tenant PKCS#12 archive. The application image provides Web Crypto.

## Decision

Read bounded, DER-encoded PKCS#12 v3 archives with a SHA-256 integrity MAC. Verify the MAC before decrypting any safe or private key. Read PBES2 AES-CBC with PBKDF2 and an explicit SHA-2 PRF. Require one encrypted private key and one X.509 certificate with the matching local key identifier. Additional X.509 certificates can accompany the signer certificate. Import the private key for signing as non-extractable and verify that it matches the certificate.

## Consequences

Default OpenSSL 3 exports are supported. Archives with missing MACs, plaintext private keys or legacy algorithms require export to the supported format. The parser needs no extra runtime dependency and does not send data outside the installation.

[PKCS#12 archive format](https://www.rfc-editor.org/rfc/rfc7292.html) · [PBES2 and PBKDF2](https://www.rfc-editor.org/rfc/rfc8018.html)
