# OWASP ASVS 5.0.0 evidence

The release target is Level 2 of the [OWASP Application Security Verification Standard](https://asvs.owasp.org/downloads/). Its 5.0.0 catalogue contains 70 Level 1 requirements and 183 Level 2 requirements. The evidence table records the surfaces exercised by WrongForm's checks. See the [complete checklist](#level-2-checklist) for the status of every target requirement. [Versioned requirements catalogue](https://github.com/OWASP/ASVS/blob/c0930bfdda1bfca01b3a4b248667e6a95a8a25ae/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json)

| Requirement | Evidence | Scope |
| --- | --- | --- |
| v5.0.0-3.3.1 | [Packaged sign-in cookie checks](../../deploy/smoke-browser.mjs) | The browser reports Secure, host-scoped session and CSRF cookies before and after authenticator verification. |
| v5.0.0-3.3.2 | [Packaged sign-in cookie checks](../../deploy/smoke-browser.mjs) | Both sign-in cookies use SameSite=Lax. |
| v5.0.0-3.3.4 | [Packaged sign-in cookie checks](../../deploy/smoke-browser.mjs) | The session cookie uses HttpOnly. The CSRF cookie is available to the first-party client. |
| v5.0.0-3.4.1 | [Server response policy](../../apps/server/src/http/security.test.ts), [Caddy HTTPS smoke](../../deploy/caddy/smoke-hsts.sh) | The server emits one-year HSTS for an HTTPS installation. The bundled Caddy deployment can add subdomain inheritance on the primary hostname. The check covers a successful response, an application error and the HTTP redirect. Verify the policy separately at each production HTTPS hostname. [Configuration](../../apps/docs/content/deploy/custom-domains.md) |
| v5.0.0-3.4.3 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Sign-in, a published form with the default policy, and an anonymous account API response use distinct CSP nonces. The served HTML matches the policy nonce. |
| v5.0.0-3.4.4 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Each response uses `X-Content-Type-Options: nosniff`. |
| v5.0.0-3.4.5 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Each response uses `Referrer-Policy: no-referrer`. |
| v5.0.0-3.4.6 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts), [published form embed policy](../specs/07-api.md) | The sampled routes deny framing. Embedded forms have an explicit published policy. |
| v5.0.0-3.5.1 | [Packaged publish session proof](../../apps/admin/test/e2e/company-delivery.e2e.ts), [router CSRF checks](../../apps/server/src/http/security.test.ts) | Form publication requires the session-bound request header in both database placements. The authorized publication uses the header and cookie through the SDK. |
| v5.0.0-6.2.1 | [Provisioning schema tests](../../packages/kernel/src/identity/passwords.test.ts), [CLI provisioning](../../packages/postgres/src/platform-admin.integration.test.ts), [local password change](../../packages/postgres/src/account-password.integration.test.ts) | New local passwords require at least eight Unicode code points. A higher organization minimum takes precedence. Existing short credentials still verify. |
| v5.0.0-6.2.2 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts) | An authenticated account changes its password and signs in with the updated credential. |
| v5.0.0-6.2.3 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts) | The endpoint requires the current and new passwords. An incorrect current password leaves the credential intact. |
| v5.0.0-6.2.5 | [Provisioning validation](../../packages/kernel/src/identity/passwords.test.ts), [account-security dialog](../../apps/admin/src/pages/auth/account-password.browser.test.tsx) | Tests accept new local passwords made entirely of Unicode symbols. The dialog submits the input without a character-class rule. |
| v5.0.0-6.2.6 | [Organization login](../../apps/admin/src/pages/auth/login.browser.test.tsx), [account-security dialog](../../apps/admin/src/pages/auth/account-password.tsx), [installation setup](../../apps/admin/src/pages/setup/setup.tsx) | The login test checks masking and the reveal control. Setup and account security declare password inputs. |
| v5.0.0-6.2.7 | [Browser setup and sign-in](../../packages/postgres/src/setup.integration.test.ts), [account-security dialog](../../apps/admin/src/pages/auth/account-password.browser.test.tsx) | Chromium signs in using a pasted password. The sign-in and password-change fields declare standard autocomplete hints for browser and external password tools. |
| v5.0.0-6.2.8 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts), [password hashing](../../packages/kernel/src/identity/passwords.test.ts) | Verification preserves surrounding spaces and distinguishes two passwords with the same long prefix. |
| v5.0.0-6.2.9 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts) | A new password longer than 64 characters is accepted and verifies with its full input. |
| v5.0.0-6.2.10 | [Local password verification](../../packages/kernel/src/identity/passwords.ts), [aged account browser sign-in](../../packages/postgres/src/setup.integration.test.ts), [local password change](../../packages/postgres/src/account-password.integration.test.ts) | The browser signs in after the account creation time is moved two years back. Voluntary password change invalidates the previous credential. |
| v5.0.0-6.3.2 | [Fresh installation and administrator setup](../../packages/postgres/src/setup.integration.test.ts), [CLI provisioning](../../packages/postgres/src/platform-admin.integration.test.ts) | A migrated installation starts with no user accounts. Setup and the CLI create the first administrator only through explicit provisioning. |
| v5.0.0-6.5.1 | [Authenticator and recovery codes](../../packages/postgres/src/totp.integration.test.ts) | Concurrent attempts to use the same TOTP code or recovery code result in one successful session. |
| v5.0.0-6.5.2 | [Recovery code generation and storage](../../packages/kernel/src/identity/totp.ts), [PostgreSQL storage](../../packages/postgres/src/totp.integration.test.ts) | The stored lookup secrets are SHA-256 digests of codes generated from 128 random bits. The database test checks that the plaintext codes are absent. |
| v5.0.0-6.5.3 | [Authenticator implementation](../../packages/kernel/src/identity/totp.ts) | Node's cryptographic random generator supplies authenticator seeds and recovery codes. |
| v5.0.0-6.5.4 | [Recovery code generator](../../packages/kernel/src/identity/totp.ts) | Each recovery code is encoded from 16 random bytes. This evidence covers recovery codes. |
| v5.0.0-6.5.5 | [Management email sign-in](../../packages/postgres/src/magic-login.integration.test.ts), [authenticator time window](../../packages/kernel/src/identity/totp-code.test.ts), [respondent verification](../../packages/postgres/src/respondent-verification-http.integration.test.ts), [saved drafts](../../packages/postgres/src/respondent-resume-http.integration.test.ts), [response corrections](../../packages/postgres/src/submission-correction.integration.test.ts), [external approvals](../../packages/postgres/src/workflow-actions.integration.test.ts), [tracking receipts](../../packages/postgres/src/respondent-submit-http.integration.test.ts), [assigned tracking](../../packages/postgres/src/assigned-workflow-status.integration.test.ts) | Email and SMS authorization lasts at most ten minutes. Authenticator codes apply only to the current 30-second step. Durable recovery URLs only request another proof at the recorded verified address. Browser tracking receipts have a separate proof issued directly to the respondent. [Invitation activation](../adr/1135-invitation-activation-is-separate-from-sign-in.md) changes the named membership and issues no sign-in session. |
| v5.0.0-6.8.1 | [OIDC account association](../../packages/postgres/src/oidc-account.integration.test.ts), [SAML portal sign-in](../../packages/postgres/src/saml-portal-login.integration.test.ts) | Separate providers establish separate account associations for the same provider subject string. OIDC repeat sign-in resolves the original account in the provider namespace. Existing account association by verified email follows the tenant verified-domain rule. |
| v5.0.0-6.8.2 | [OIDC signature configuration](../../plugins/auth-oidc/src/protocol.ts), [OIDC sign-in](../../packages/postgres/src/oidc-login.integration.test.ts), [SAML signature configuration](../../plugins/auth-saml/src/protocol.ts), [SAML protocol checks](../../plugins/auth-saml/src/protocol.test.ts) | OIDC requires a signed identity token and checks the published verification key. SAML requires signed assertions and responses. The tests accept the configured signer and reject a mismatched key or certificate. |
| v5.0.0-6.8.3 | [SAML protocol checks](../../plugins/auth-saml/src/protocol.test.ts), [SAML request state](../../packages/postgres/src/saml-login-states.integration.test.ts), [SAML portal replay records](../../packages/postgres/src/saml-portal-approvals.integration.test.ts), [SAML portal sign-in](../../packages/postgres/src/saml-portal-login.integration.test.ts) | The signed SP response is bound to the exact request, whose database state is consumed once. The portal records a unique assertion digest per provider and accepts the corresponding approval once in the originating browser. |
| v5.0.0-6.8.4 | [Federated session policy](../specs/07-api.md), [OIDC sign-in](../../packages/postgres/src/oidc-login.integration.test.ts), [SAML portal sign-in](../../packages/postgres/src/saml-portal-login.integration.test.ts) | Both providers establish primary authentication. WrongForm measures strength and recency locally. A signed OIDC token reporting MFA grants zero organization permissions under a required local MFA policy. SAML portal sign-in also enforces that policy. |
| v5.0.0-7.1.1 | [Self-hosting session policy](../operations/self-hosting.md), [session lifetime decision](../adr/1128-cap-management-session-lifetime.md) | The installation and organization inactivity behavior, total lifetime and its rationale are documented. |
| v5.0.0-7.1.2 | [Operator session policy](../operations/self-hosting.md), [Management session integration](../../packages/postgres/src/identity-sessions.integration.test.ts) | Accounts can hold parallel sessions without an application count limit. A new sign-in preserves existing sessions. Each session has its own expiration and revocation. |
| v5.0.0-7.1.3 | [Operator session policy](../operations/self-hosting.md), [OIDC session policy](../adr/0821-tenant-bound-oidc-sessions.md), [SAML session policy](../adr/0843-tenant-bound-saml-sessions.md) | WrongForm manages its application sessions. The OIDC and SAML providers independently manage their browser sessions. The guide defines local expiry, logout, provider revision checks and the conditions for a fresh sign-in flow. |
| v5.0.0-7.2.1 | [Server session authentication](../../apps/server/src/services/identity/session-http.test.ts), [PostgreSQL session verification](../../packages/postgres/src/identity-sessions.integration.test.ts) | The server resolves session tokens and checks revocation, account status and expiry in PostgreSQL. |
| v5.0.0-7.2.2 | [Session issuance tests](../../packages/kernel/src/identity/sessions.test.ts), [PostgreSQL token storage](../../packages/postgres/src/identity-sessions.integration.test.ts) | Each sign-in produces a fresh reference token. PostgreSQL stores its SHA-256 digest. |
| v5.0.0-7.2.3 | [Session token generator](../../packages/kernel/src/identity/session-tokens.ts), [Session issuance tests](../../packages/kernel/src/identity/sessions.test.ts) | The generator reads 32 bytes from Node's cryptographic random generator. Tests check the encoded length and server-side binding. |
| v5.0.0-7.2.4 | [Packaged second-factor sign-in](../../deploy/smoke-browser.mjs) | Completing authenticator verification changes the session and CSRF values in the browser, including on sign-in after the installation restarts. |
| v5.0.0-7.3.1 | [Organization inactivity](../../packages/postgres/src/tenant-mfa-policy.integration.test.ts), [session verification](../../packages/postgres/src/identity-sessions.integration.test.ts) | An idle organization session is asked to reauthenticate. The general session test checks sliding renewal and rejection after expiry. |
| v5.0.0-7.3.2 | [Management session deadlines](../../packages/postgres/src/identity-sessions.integration.test.ts) | Activity and second-factor rotation cannot extend a session beyond seven days. The aged row must sign in again even if its stored rolling expiry is later. |
| v5.0.0-7.4.1 | [Packaged sign-out check](../../deploy/smoke-browser.mjs), [session storage tests](../../packages/postgres/src/identity-sessions.integration.test.ts) | Signing out of the platform makes the previous session unusable. PostgreSQL tests cover expiry. |
| v5.0.0-7.4.2 | [Account disablement decision](../adr/1137-revoke-sessions-on-account-disable.md), [PostgreSQL session lifecycle](../../packages/postgres/src/identity-sessions.integration.test.ts) | Disabling an account revokes its management sessions in the same transaction. Reactivation requires a fresh sign-in. Upgrade revokes outstanding sessions for already disabled accounts and preserves revocation records. |
| v5.0.0-7.4.3 | [Account security dialog](../../apps/admin/src/pages/auth/account-password.browser.test.tsx), [transactional password change](../../packages/postgres/src/account-password.integration.test.ts), [TOTP enrollment](../../packages/postgres/src/totp.integration.test.ts) | Local password changes can close other sessions. The initiating and unrelated sessions remain usable. A failed transaction preserves the previous password and sessions. TOTP enrollment also closes other sessions. |
| v5.0.0-7.5.1 | [Passkey management](../../packages/postgres/src/passkey-credentials.integration.test.ts), [passkey challenge policy](../../packages/kernel/src/identity/passkey-challenges.test.ts) | Adding and removing a passkey require a recent verified session. The removal transaction also checks the currently presented session token. |
| v5.0.0-7.6.1 | [Federated session integration](../../packages/postgres/src/identity-sessions.integration.test.ts), [Operator session policy](../operations/self-hosting.md) | OIDC and SAML application sessions respect the local deadline and the active provider revision. WrongForm logout revokes only the invoking session. Provider browser sessions follow upstream policy when a user starts a fresh federated sign-in. |
| v5.0.0-8.2.1 | [Default role API contracts](../../packages/postgres/src/permissions.integration.test.ts) | The owner, admin, editor, reviewer, and viewer get the documented results for form reads, creation options, organization details, and member and role lists. |
| v5.0.0-8.2.2 | [Packaged response and attachment checks](../../apps/admin/test/e2e/company-delivery.e2e.ts) | The authorized session receives its response, attachment grant and PDF bytes. The session scoped to the other organization receives 404 for the same response and attachment grant. |
| v5.0.0-8.3.1 | [Server-side role enforcement](../../packages/postgres/src/permissions.integration.test.ts), [PostgreSQL RLS](../../tooling/db-tests/phase-1-rls.sql) | The sampled routes enforce permissions at the application layer. The RLS preflight checks independent database controls. |
| v5.0.0-8.4.1 | [Packaged organization scope check](../../apps/admin/test/e2e/company-delivery.e2e.ts), [PostgreSQL RLS preflight](../../tooling/db-tests/phase-1-rls.sql), [partition policy](../../packages/postgres/src/partition-maintenance.integration.test.ts) | An account with membership in both organizations can read the form and response in its selected organization. Each resource returns 404 under the session scoped to the other organization. The packaged test covers shared and assigned placements. PostgreSQL checks forced tenant policies and direct partition privileges. |
| v5.0.0-11.3.2 | [Response envelope encryption](../../packages/kernel/src/security/envelope.test.ts), [secret storage](../../packages/kernel/src/security/secrets.test.ts) | The selected at-rest envelopes use AES-GCM for response data, drafts and installation secrets. |
| v5.0.0-11.3.3 | [Authenticated envelope tests](../../packages/kernel/src/security/envelope.test.ts) | The envelope tests check integrity and enforce associated tenant, record and key-version scope. |
| v5.0.0-13.4.1 | [Runtime package check](../../deploy/check-runtime-package.mjs), [application smoke](../../deploy/smoke.sh), [renderer smoke](../../deploy/renderer-smoke.sh) | The runtime package directories are checked recursively for source control metadata. |
| v5.0.0-13.4.4 | [Listener test](../../apps/server/src/http/security.test.ts), [Compose smoke](../../deploy/smoke.sh) | The Node listener responds to TRACE with an empty 501 before application dispatch. |
| v5.0.0-13.4.5 | [Compose smoke](../../deploy/smoke.sh), [platform browser session](../../deploy/smoke-browser.mjs), [API contract](../specs/07-api.md) | The default public listener serves readiness and public OpenAPI. Detailed health requires platform access after MFA. The public listener has no metrics route. |
| v5.0.0-14.3.2 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts), [admin shell tests](../../apps/server/src/http/admin-spa.test.ts) | Sign-in and the ordinary published form use `Cache-Control: no-store`. The admin shell tests cover authenticated HTML. |
| v5.0.0-15.1.2 | [Runtime inventory](../operations/self-hosting.md), [source CI](../../.github/workflows/ci.yml) | CI publishes a CycloneDX inventory for the npm production dependencies of the deployment, administration frontend, form runtime, and PDF renderer. |
| v5.0.0-16.4.1 | [Audit archive encoding](../../packages/postgres/src/audit-partition-keys.integration.test.ts) | The local JSONL export keeps a multiline Unicode value in one record and preserves it when decoded. The archive still verifies after PostgreSQL partition cutover. |
| v5.0.0-16.5.1 | [HTTP problem response tests](../../apps/server/src/http/app.test.ts) | Generic, non-cacheable API problem bodies contain only documented fields for unexpected and typed server errors. Readiness reports the dependency outcome through its status response. |

Run the packaged checks from the workspace with the deployment image and Playwright installed.

```sh
pnpm exec turbo run build --filter=@wrongform/sdk
WRONGFORM_IMAGE=wrongform:ci-deployment node apps/admin/test/e2e/company-delivery.e2e.ts 1 --placements
```

[CI](../../.github/workflows/ci.yml) runs the command with the image built by the deployment smoke test.

The session rotation check runs in both `deploy/smoke.sh --browser` and `deploy/smoke.sh --browser-smtp`. The SMTP smoke test also verifies session revocation after sign-out.


## Known open requirements

| Requirement | Release status |
| --- | --- |
| v5.0.0-6.2.4 | Open. The current policy uses the organization minimum. The common-password catalogue check remains pending. [ADR 0951](../adr/0951-offline-compromised-password-list.md) |
| v5.0.0-6.2.12 | Open. The breach catalogue was deferred by the installation owner's local-policy decision. [ADR 0951](../adr/0951-offline-compromised-password-list.md) |
| v5.0.0-11.4.2 | Open for legacy passwords awaiting their next successful verification. New and updated passwords use scrypt v2. [ADR 1123](../adr/1123-activate-scrypt-v2.md) |

## Level 2 checklist

Mapped evidence has the scope described above. Tracked open requirements have a known gap. Requirements awaiting assessment need an applicability decision or evidence before release.

Run `node tooling/security/asvs-checklist.ts /path/to/ASVS-5.0.0-en-flat.json` with the versioned catalogue linked above. Add `--check` to validate the current table and its local evidence links. The regular test suite also checks the identifier set and table consistency offline.

<!-- asvs-level-2:start -->

**55 mapped, 3 tracked open, 195 awaiting assessment**

| Chapter | Mapped evidence | Tracked open | Awaiting assessment |
| --- | --- | --- | --- |
| V1 | — | — | 1.1.1, 1.1.2, 1.2.1, 1.2.2, 1.2.3, 1.2.4, 1.2.5, 1.2.6, 1.2.7, 1.2.8, 1.2.9, 1.3.1, 1.3.2, 1.3.3, 1.3.4, 1.3.5, 1.3.6, 1.3.7, 1.3.8, 1.3.9, 1.3.10, 1.3.11, 1.4.1, 1.4.2, 1.4.3, 1.5.1, 1.5.2 |
| V2 | — | — | 2.1.1, 2.1.2, 2.1.3, 2.2.1, 2.2.2, 2.2.3, 2.3.1, 2.3.2, 2.3.3, 2.3.4, 2.4.1 |
| V3 | 3.3.1, 3.3.2, 3.3.4, 3.4.1, 3.4.3, 3.4.4, 3.4.5, 3.4.6, 3.5.1 | — | 3.2.1, 3.2.2, 3.3.3, 3.4.2, 3.5.2, 3.5.3, 3.5.4, 3.5.5, 3.7.1, 3.7.2 |
| V4 | — | — | 4.1.1, 4.1.2, 4.1.3, 4.2.1, 4.3.1, 4.3.2, 4.4.1, 4.4.2, 4.4.3, 4.4.4 |
| V5 | — | — | 5.1.1, 5.2.1, 5.2.2, 5.2.3, 5.3.1, 5.3.2, 5.4.1, 5.4.2, 5.4.3 |
| V6 | 6.2.1, 6.2.2, 6.2.3, 6.2.5, 6.2.6, 6.2.7, 6.2.8, 6.2.9, 6.2.10, 6.3.2, 6.5.1, 6.5.2, 6.5.3, 6.5.4, 6.5.5, 6.8.1, 6.8.2, 6.8.3, 6.8.4 | 6.2.4, 6.2.12 | 6.1.1, 6.1.2, 6.1.3, 6.2.11, 6.3.1, 6.3.3, 6.3.4, 6.4.1, 6.4.2, 6.4.3, 6.4.4, 6.6.1, 6.6.2, 6.6.3 |
| V7 | 7.1.1, 7.1.2, 7.1.3, 7.2.1, 7.2.2, 7.2.3, 7.2.4, 7.3.1, 7.3.2, 7.4.1, 7.4.2, 7.4.3, 7.5.1, 7.6.1 | — | 7.4.4, 7.4.5, 7.5.2, 7.6.2 |
| V8 | 8.2.1, 8.2.2, 8.3.1, 8.4.1 | — | 8.1.1, 8.1.2, 8.2.3 |
| V9 | — | — | 9.1.1, 9.1.2, 9.1.3, 9.2.1, 9.2.2, 9.2.3, 9.2.4 |
| V10 | — | — | 10.1.1, 10.1.2, 10.2.1, 10.2.2, 10.3.1, 10.3.2, 10.3.3, 10.3.4, 10.4.1, 10.4.2, 10.4.3, 10.4.4, 10.4.5, 10.4.6, 10.4.7, 10.4.8, 10.4.9, 10.4.10, 10.4.11, 10.5.1, 10.5.2, 10.5.3, 10.5.4, 10.5.5, 10.6.1, 10.6.2, 10.7.1, 10.7.2, 10.7.3 |
| V11 | 11.3.2, 11.3.3 | 11.4.2 | 11.1.1, 11.1.2, 11.2.1, 11.2.2, 11.2.3, 11.3.1, 11.4.1, 11.4.3, 11.4.4, 11.5.1, 11.6.1 |
| V12 | — | — | 12.1.1, 12.1.2, 12.1.3, 12.2.1, 12.2.2, 12.3.1, 12.3.2, 12.3.3, 12.3.4 |
| V13 | 13.4.1, 13.4.4, 13.4.5 | — | 13.1.1, 13.2.1, 13.2.2, 13.2.3, 13.2.4, 13.2.5, 13.3.1, 13.3.2, 13.4.2, 13.4.3 |
| V14 | 14.3.2 | — | 14.1.1, 14.1.2, 14.2.1, 14.2.2, 14.2.3, 14.2.4, 14.3.1, 14.3.3 |
| V15 | 15.1.2 | — | 15.1.1, 15.1.3, 15.2.1, 15.2.2, 15.2.3, 15.3.1, 15.3.2, 15.3.3, 15.3.4, 15.3.5, 15.3.6, 15.3.7 |
| V16 | 16.4.1, 16.5.1 | — | 16.1.1, 16.2.1, 16.2.2, 16.2.3, 16.2.4, 16.2.5, 16.3.1, 16.3.2, 16.3.3, 16.3.4, 16.4.2, 16.4.3, 16.5.2, 16.5.3 |
| V17 | — | — | 17.1.1, 17.2.1, 17.2.2, 17.2.3, 17.2.4, 17.3.1, 17.3.2 |

<!-- asvs-level-2:end -->
