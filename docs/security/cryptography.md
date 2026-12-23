# Cryptographic keys and trust material

Review this inventory when a bundled release adds or changes a key, algorithm,
purpose, or trust anchor. Keep deployment-specific records of owners, versions,
approved uses, expiry dates and recovery locations. Record identifiers and
certificate fingerprints in those records. Keep private bytes and credentials
in protected storage. [OWASP ASVS 5.0.0 cryptography](https://github.com/OWASP/ASVS/blob/c0930bfdda1bfca01b3a4b248667e6a95a8a25ae/5.0/en/0x20-V11-Cryptography.md)

## Application material

| Material | Purpose and boundary | Implementation |
| --- | --- | --- |
| Installation master key and secret-encryption keys | The configured 32-byte root supplies versioned HKDF-SHA-256 keys for AES-256-GCM secret envelopes. Envelopes authenticate the owner, tenant, secret name, format and key version. The configured API and worker share this root for one installation. Treat a copy of it as access to every application purpose derived from it. | [Startup wiring](../../apps/server/src/configured-server.ts) · [Secret envelope tests](../../packages/kernel/src/security/secrets.test.ts) |
| Response wrapping and organization data keys | A versioned wrapping key protects the randomly generated 32-byte data key for one organization and key version. Response and draft envelopes authenticate their storage scope. The local KMS provider binds its AES-GCM wrapping to the supplied key reference or the legacy tenant and version context. | [Response envelope tests](../../packages/kernel/src/security/envelope.test.ts) · [Local KMS tests](../../plugins/kms-local/src/provider.test.ts) |
| Protected private file keys | Protected private files derive per-stream AES-256-GCM keys from the applicable organization data key with HKDF-SHA-256, a random salt and file context. Frames carry authenticated position and context. This format protects file bytes. Download authorization is checked separately. | [Encrypted stream tests](../../apps/server/src/services/files/encrypted-stream.test.ts) · [Server wiring](../../apps/server/src/configured-server.ts) |
| Application token and proof keys | Purpose-specific HMACs cover management CSRF, private file and receipt links, workflow proofs, and public form proof. The installation root also supplies keyed digests for uses such as privacy matching and rate-limit records. A receipt signature binds its own file, organization, disposition and expiry. | [Session token tests](../../packages/kernel/src/identity/session-tokens.test.ts) · [Signed download tests](../../apps/server/src/services/files/signed-url.test.ts) · [Workflow proofs](../../apps/server/src/services/workflow/action-token.ts) · [Privacy lookup](../../apps/server/src/services/gdpr/request-address.ts) · [Rate limiter](../../packages/kernel/src/security/rate-limit.ts) |
| Password verifiers and management factors | Password verifiers use salted scrypt. Successful validation can upgrade the previous verifier format. TOTP stores a 20-byte random seed in an encrypted envelope in the factor record and uses HMAC-SHA-1 for the authenticator protocol. Its six-digit output and the six-digit respondent contact code are short proofs with separate attempt controls. TOTP recovery codes start with 16 random bytes and use SHA-256 digests. Passkey private keys stay on authenticators. | [Password format](../adr/1123-activate-scrypt-v2.md) · [TOTP implementation](../../packages/kernel/src/identity/totp.ts) · [TOTP code](../../packages/kernel/src/identity/totp-code.ts) · [Contact verification](../../apps/server/src/services/respondent/session-verification-routes.ts) · [Authentication guide](authentication.md) |
| Opaque credentials | Management and respondent sessions, API and SCIM keys, invitations, recovery, email sign-in and login state proofs use the shared 32-byte generator. Callers bind stored digests and context to the relevant credential. | [Generator](../../packages/kernel/src/identity/session-tokens.ts) · [API keys](../../packages/kernel/src/identity/api-key-tokens.ts) · [SCIM keys](../../packages/kernel/src/identity/scim-credentials.ts) · [Respondent sessions](../../apps/server/src/services/respondent/session-start.ts) |
| Organization PDF signing identity | The organization supplies the signing key and leaf certificate as a password-protected PKCS#12 secret. The signing provider imports a signing-only Web Crypto key and can verify an RFC 3161 response against configured trust material. Its private key applies to document signatures. The public verification code is a document locator and private bytes have separate authorization. | [Provider setup](../adr/1407-register-local-pades-provider.md) · [PKCS#12 import](../../plugins/signing-pades/src/pkcs12.ts) · [Timestamp verification](../../plugins/signing-pades/src/timestamp.ts) · [Public verification route](../../apps/server/src/services/documents/verify.ts) |

## Provider and transport material

OIDC verification uses the configured provider and its public signing keys.
SAML verification uses organization-configured identity provider certificates.
The deployment operates the certificates for public HTTPS, application
upstream TLS, PostgreSQL and the optional PDF renderer endpoint. Record the
issuer, trusted names and replacement procedure for each configured service.
[OIDC protocol](../../plugins/auth-oidc/src/protocol.ts) · [SAML protocol](../../plugins/auth-saml/src/protocol.ts) · [TLS and renderer configuration](../operations/self-hosting.md)

Record outbound webhook signing secrets, payment-provider credentials, object
storage credentials, OAuth client credentials and refresh tokens separately.
Limit them to the intended organization, integration and destination. Treat
third-party keys, plugins, and operator-configured certificates as part of the
deployment inventory. [Outbound connections](../operations/network-connections.md) · [Webhook implementation](../../plugins/webhooks/src/server.ts)

## Recovery, rotation, and retirement

1. Restrict access to the installation configuration and its backups to the
   services and operators that need it. Back up the effective `masterKey`
   value, including any `WRONGFORM_MASTER_KEY` override, separately from
   database and object copies. Test recovery using the matching configuration,
   database and private objects. [Configuration loader](../../packages/kernel/src/config/load.ts)
2. Rotate organization response keys with the documented command. Check
   progress on the active database placement. Retain the wrapped versions
   required by live data, private files and retained restore points.
3. Replace the installation master key with the documented offline command.
   The new key protects new and re-encrypted values. The previous keys are
   stored encrypted with it, because stored digests, mailed links and some
   short-lived records still depend on them. Keep each replaced key for as long
   as a backup from its period is retained.
   [Procedure](../operations/self-hosting.md#replace-the-installation-master-key) ·
   [Design and remaining exposure](../adr/1671-replace-installation-master-key.md)
4. Replace signing identities, provider credentials and trust anchors through
   their respective settings or endpoint owners. When retiring old material,
   account for rollback, backup retention and validation of existing signatures.

[Backup and restore](../operations/self-hosting.md#backup-restore-and-audit) · [Response key rotation](../operations/self-hosting.md#maintenance-and-data-placement)
