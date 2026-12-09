# OWASP ASVS 5.0.0 evidence

The release target is Level 2 of the [OWASP Application Security Verification Standard](https://asvs.owasp.org/downloads/). Its 5.0.0 catalogue contains 70 Level 1 requirements and 183 Level 2 requirements. The table records the surfaces exercised by WrongForm's checks. Requirements outside the table still need an applicability decision or release evidence. [Versioned requirements catalogue](https://github.com/OWASP/ASVS/blob/c0930bfdda1bfca01b3a4b248667e6a95a8a25ae/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json)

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
| v5.0.0-6.2.8 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts), [password hashing](../../packages/kernel/src/identity/passwords.test.ts) | Verification preserves surrounding spaces and distinguishes two passwords with the same long prefix. |
| v5.0.0-6.2.9 | [Local password change](../../packages/postgres/src/account-password.integration.test.ts) | A new password longer than 64 characters is accepted and verifies with its full input. |
| v5.0.0-7.1.1 | [Self-hosting session policy](../operations/self-hosting.md), [session lifetime decision](../adr/1128-cap-management-session-lifetime.md) | The installation and organization inactivity behavior, total lifetime and its rationale are documented. |
| v5.0.0-7.2.1 | [Server session authentication](../../apps/server/src/services/identity/session-http.test.ts), [PostgreSQL session verification](../../packages/postgres/src/identity-sessions.integration.test.ts) | The server resolves session tokens and checks revocation, account status and expiry in PostgreSQL. |
| v5.0.0-7.2.2 | [Session issuance tests](../../packages/kernel/src/identity/sessions.test.ts), [PostgreSQL token storage](../../packages/postgres/src/identity-sessions.integration.test.ts) | Each sign-in produces a fresh reference token. PostgreSQL stores its SHA-256 digest. |
| v5.0.0-7.2.3 | [Session token generator](../../packages/kernel/src/identity/session-tokens.ts), [Session issuance tests](../../packages/kernel/src/identity/sessions.test.ts) | The generator reads 32 bytes from Node's cryptographic random generator. Tests check the encoded length and server-side binding. |
| v5.0.0-7.2.4 | [Packaged second-factor sign-in](../../deploy/smoke-browser.mjs) | Completing authenticator verification changes the session and CSRF values in the browser, including on sign-in after the installation restarts. |
| v5.0.0-7.3.2 | [Management session deadlines](../../packages/postgres/src/identity-sessions.integration.test.ts) | Activity and second-factor rotation cannot extend a session beyond seven days. The aged row must sign in again even if its stored rolling expiry is later. |
| v5.0.0-7.4.1 | [Packaged sign-out check](../../deploy/smoke-browser.mjs), [session storage tests](../../packages/postgres/src/identity-sessions.integration.test.ts) | Signing out of the platform makes the previous session unusable. PostgreSQL tests cover expiry. |
| v5.0.0-7.4.3 | [Account security dialog](../../apps/admin/src/pages/auth/account-password.browser.test.tsx), [transactional password change](../../packages/postgres/src/account-password.integration.test.ts), [TOTP enrollment](../../packages/postgres/src/totp.integration.test.ts) | Local password changes can close other sessions. The initiating and unrelated sessions remain usable. A failed transaction preserves the previous password and sessions. TOTP enrollment also closes other sessions. |
| v5.0.0-8.2.1 | [Default role API contracts](../../packages/postgres/src/permissions.integration.test.ts) | The owner, admin, editor, reviewer, and viewer get the documented results for form reads, creation options, organization details, and member and role lists. |
| v5.0.0-8.2.2 | [Packaged response and attachment checks](../../apps/admin/test/e2e/company-delivery.e2e.ts) | The authorized session receives its response, attachment grant and PDF bytes. The session scoped to the other organization receives 404 for the same response and attachment grant. |
| v5.0.0-8.4.1 | [Packaged organization scope check](../../apps/admin/test/e2e/company-delivery.e2e.ts), [PostgreSQL RLS preflight](../../tooling/db-tests/phase-1-rls.sql), [partition policy](../../packages/postgres/src/partition-maintenance.integration.test.ts) | An account with membership in both organizations can read the form and response in its selected organization. Each resource returns 404 under the session scoped to the other organization. The packaged test covers shared and assigned placements. PostgreSQL checks forced tenant policies and direct partition privileges. |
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


## Open password requirements

| Requirement | Release status |
| --- | --- |
| v5.0.0-6.2.4 | Open. The current policy uses the organization minimum. The common-password catalogue check remains pending. [ADR 0951](../adr/0951-offline-compromised-password-list.md) |
| v5.0.0-6.2.12 | Open. The breach catalogue was deferred by the installation owner's local-policy decision. [ADR 0951](../adr/0951-offline-compromised-password-list.md) |
| v5.0.0-11.4.2 | Open for legacy passwords awaiting their next successful verification. New and updated passwords use scrypt v2. [ADR 1123](../adr/1123-activate-scrypt-v2.md) |
