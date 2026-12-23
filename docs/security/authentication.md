# Management sign-in and recovery

## Sign-in methods

Use the installation sign-in address for personal and platform accounts. Organization sign-in links identify the organization and show its enabled work-account providers. Provider availability comes from the running installation and the selected organization. [Identity API](../specs/07-api.md#41-oturum-ve-kimlik-faz-1-faz-7)

If a saved sign-in URL requests email sign-in and the installation no longer offers it, the page explains why and shows its available sign-in options. This message depends on installation configuration. [Sign-in availability](../adr/1184-explain-unavailable-email-sign-in.md)

| Method | Primary proof and scope | Additional checks |
| --- | --- | --- |
| Local password | The ready password provider verifies the password for the normalized email address. | Platform and organization MFA rules apply. Selecting an organization also applies its sign-in policy. |
| Email link | The ready email provider delivers a ten-minute link to an active account. The browser confirms that specific link before it is consumed. | Delivery must be ready. A successful confirmation creates a local sign-in session for the stored destination and applies MFA. |
| Passkey | The installation’s WebAuthn origin issues a discoverable challenge. The verifier requires user verification and checks the registered credential. | A passkey used as the primary method cannot also satisfy the passkey second-factor step. |
| OIDC | An enabled organization provider verifies the code and the browser-bound authorization attempt. | The callback requires the configured client ID as the sole ID token audience. Any authorized party claim must match. Issuer and role checks apply, and the resulting session is scoped to the organization and its federated MFA policy. [Client audience policy](../adr/1487-bind-oidc-id-tokens-to-the-configured-client.md) |
| SAML | An enabled organization provider verifies the signed response and the browser-bound attempt. | The assertion and local role must satisfy the organization policy. The optional provider-portal flow also requires explicit confirmation in the same browser and is disabled by default. |

The operator can require a second factor for platform administrators through `security.mfaRequiredForPlatformAdmins`, enabled by default. An enrolled authenticator also triggers the local second-factor flow. Organization MFA requirements can vary by role, method and the organization’s federated policy. A pending session is limited to authentication steps until the required factor is satisfied. [Organization MFA policy](../adr/0862-tenant-security-policy-storage.md) · [Federated session checks](../adr/0884-tenant-sso-policy-enforcement.md)

A new organization requires a second factor for its owner and administrator roles when the authenticator app provider is available at creation. An owner without a factor can sign in, add one under **Account security** and then open the organization. The organization can change the requirement in its settings. Existing organizations and the demo organization created by the CLI keep their current policy. [Default organization MFA](../adr/1670-decide-remaining-asvs-items.md)

The setup key authorizes initial operator provisioning. The operator chooses the first password. Invitation acceptance activates the intended membership and takes the recipient back to normal sign-in. API keys and SCIM credentials authenticate scoped API calls. Public form session tokens authorize the associated respondent session. These credentials have their own issuance, scope and expiration rules. [Installation setup](../operations/self-hosting.md) · [Invitation activation](../adr/1135-invitation-activation-is-separate-from-sign-in.md) · [API scopes](../specs/07-api.md)

Email confirmation uses a host-prefixed cookie bound to the digest of the proof. New links keep the proof in the browser fragment and submit it in same-origin request bodies. The delivered link still requires explicit confirmation. [Email confirmation transport](../adr/1193-send-magic-link-proof-outside-addresses.md)

Opening another sign-in link in the same tab clears the previous confirmation. After preparation, the page enables confirmation for the current address. [Sign-in link navigation](../adr/1549-follow-the-current-email-sign-in-link.md)

OIDC and SAML use short-lived, secure-prefixed cookies limited to the exact provider callback or portal confirmation path. The unprefixed names from early development versions are no longer read. [Federated cookie names](../adr/1180-secure-federated-proof-cookie-names.md) · [Removal decision](../adr/1670-decide-remaining-asvs-items.md)

## Attempt limits

The packaged limits use rolling fifteen-minute windows. The values come from the routes. Configure trusted proxy peers to preserve separate client address budgets when deploying behind a reverse proxy. [Proxy configuration](../../apps/docs/content/deploy/custom-domains.md#preserve-client-addresses-for-rate-limits)

| Operation | Budget in each window |
| --- | --- |
| Password sign-in | 50 requests per client IP and 10 per normalized email address |
| Email link | 50 requests per client IP for requests and confirmations, with 10 delivery requests per normalized email address |
| Primary passkey | 50 requests per client IP across challenge creation and verification |
| Password recovery | 50 requests per client IP, 10 starts per normalized email address, and 10 verification requests per recovery browser |
| TOTP and recovery code | 50 requests per client IP, with 10 verification requests for the pending session token |
| Passkey second factor | 10 requests per pending session across options and confirmation |
| OIDC and SAML | 50 requests per client IP in each route group, including initiation and callback or assertion handling |

Exhausted budgets return HTTP 429 with `Retry-After`. The limiter stores keyed digests and timestamps in PostgreSQL. Attempts age out automatically and leave the account status unchanged. Repeated attempts for the same address can temporarily delay password sign-in for that address. The IP budget also includes malformed password requests. Password verification gives the same response for incorrect credentials, missing users and disabled users. Failed authentication audit entries contain the method and outcome. [Password integration test](../../packages/postgres/src/passwords.integration.test.ts) · [PostgreSQL limiter](../../packages/kernel/src/security/rate-limit.ts)

## Local password policy

New passwords are checked during first-administrator setup, authenticated
password changes and authorized recovery. The complete candidate is compared
with `WrongForm`, `Wrong Form`, the account email and its local part. The
comparison normalizes Unicode with NFKC, trims surrounding whitespace and
lowercases both values. Accepted passwords are hashed and verified as supplied.
[ADR 1490](../adr/1490-reject-context-specific-local-passwords.md)

## Account recovery

Keep the recovery codes issued at authenticator enrollment. Each code can satisfy the authenticator step once, after primary sign-in, and session verification rotates the session cookies. Managing a passkey requires recent authentication. TOTP removal requires an authenticated eligible account and a current authenticator code. [Authenticator and recovery codes](../../packages/postgres/src/totp.integration.test.ts) · [Passkey management](../adr/0809-passkey-registration-management.md) · [Authenticator removal](../adr/0127-totp-self-service-removal.md)

Choose **Forgot your password?** on the management sign-in page. Use a previously registered passkey or, when installation email is available, open the reset link within five minutes in the browser that requested it. The reset checks current account and organization MFA rules. A primary passkey does not satisfy the additional factor. After the new password is saved, existing application sessions end and you can sign in again under your normal organization policy. [Password recovery contract](../adr/1185-recover-local-password-with-existing-factors.md) · [Browser and email proofs](../adr/1311-serve-password-recovery-proofs.md)

The signed-in password change form requires the current password. [Password change contract](../adr/0950-change-existing-account-password.md)

### Accounts that lost every factor

Check the person's identity in person, by video call or by calling a phone number you already have. Do not rely on a request that arrives by email. Then open **Platform › Account access › Reset the second step**, enter the account email and choose how you checked. This removes the authenticator, recovery codes and passkeys and ends the account's sessions. The person signs in with their password or email link and sets up a new second step.

Platform administrators are reset on the server by an operator with database access:

```sh
wrongform reset-account-factors --database-url-file /path/to/database-url \
  --email admin@example.com --verification in-person
```

Both paths write an `auth.factors.reset` entry to the platform audit chain and send the account holder an email when installation email is available. [Recovery decision](../adr/1667-recover-accounts-without-factors.md)
