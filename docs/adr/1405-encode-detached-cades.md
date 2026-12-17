# ADR 1405 — Encode detached CAdES locally

Status: Accepted

## Context

The PDF signature slot requires a detached CMS object. The installation image has Web Crypto and has no OpenSSL command-line executable.

## Decision

Encode the CMS container in the signing package and use Web Crypto for digest, signing and matching the signer key to the certificate. Support RSA PKCS#1 v1.5 with SHA-256 or stronger and ECDSA on the NIST P-256, P-384 and P-521 curves. Use DER-ordered signed attributes, including the content type, document digest and SHA-256 ESS signing-certificate reference. Use the PDF signature dictionary for the claimed signing time.

## Consequences

The CMS encoder uses no external service or additional runtime dependency. The PostgreSQL CI workflow uses OpenSSL and Poppler for independent test verification. The local provider will obtain the private key and certificates from the tenant PKCS#12 credential.

[CMS message digest calculation](https://www.rfc-editor.org/rfc/rfc5652.html#section-5.4) · [ESS certificate references](https://www.rfc-editor.org/rfc/rfc5035.html)
