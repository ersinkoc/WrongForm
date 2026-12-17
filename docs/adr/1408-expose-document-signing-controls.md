# ADR 1408 — Expose document signing controls

Status: Accepted

## Context

The local signer is installed with WrongForm. Organization administrators and document designers need to configure it through the same screens they already use for plugins and PDF templates.

## Decision

Accept a PKCS#12 file and its password in the local signer's plugin settings. Store them through the existing write-only tenant secret endpoint. List current, enabled signing providers through a form-scoped document management endpoint. Use the same publish-time signing controls in the PDF designer and existing-PDF editor.

## Consequences

Signature settings follow the template version. Leaving the settings alone preserves the current version's selection, and clearing them publishes an unsigned configuration. Existing PDF previews remain layout proofs. Credential values are never read back into the browser.
