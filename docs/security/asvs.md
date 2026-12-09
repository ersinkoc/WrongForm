# OWASP ASVS 5.0.0 evidence

The release target is Level 2 of the [OWASP Application Security Verification Standard](https://asvs.owasp.org/downloads/). The checks below record evidence for the HTTP responses exercised by the disposable Compose deployment and the server test suite. Requirements and surfaces omitted from this table still need release evidence.

| Requirement | Evidence | Scope |
| --- | --- | --- |
| v5.0.0-3.4.1 | [HTTPS response policy test](../../apps/server/src/http/security.test.ts) | The server emits HSTS when the configured public URL uses HTTPS. Check the header at the public hostname after configuring the [production proxy](../operations/self-hosting.md). |
| v5.0.0-3.4.3 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Sign-in, a published form with the default policy, and an anonymous account API response use distinct CSP nonces. The served HTML matches the policy nonce. |
| v5.0.0-3.4.4 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Each response uses `X-Content-Type-Options: nosniff`. |
| v5.0.0-3.4.5 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts) | Each response uses `Referrer-Policy: no-referrer`. |
| v5.0.0-3.4.6 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts), [published form embed policy](../specs/07-api.md) | The sampled routes deny framing. Embedded forms have an explicit published policy. |
| v5.0.0-8.2.2 | [Packaged response and attachment checks](../../apps/admin/test/e2e/company-delivery.e2e.ts) | The authorized session receives its response, attachment grant and PDF bytes. The session scoped to the other organization receives 404 for the same response and attachment grant. |
| v5.0.0-8.4.1 | [Packaged organization scope check](../../apps/admin/test/e2e/company-delivery.e2e.ts) | An account with membership in both organizations can read the form and response in its selected organization. Each resource returns 404 under the session scoped to the other organization. The test covers shared and assigned database placements. |
| v5.0.0-14.3.2 | [Packaged response policy check](../../apps/admin/test/e2e/http-policy.e2e.ts), [admin shell tests](../../apps/server/src/http/admin-spa.test.ts) | Sign-in and the ordinary published form use `Cache-Control: no-store`. The admin shell tests cover authenticated HTML. |

| v5.0.0-15.1.2 | [Runtime inventory](../operations/self-hosting.md), [source CI](../../.github/workflows/ci.yml) | CI publishes a CycloneDX inventory for the npm production dependencies of the deployment, administration frontend, form runtime, and PDF renderer. |
Run the packaged checks from the workspace with the deployment image and Playwright installed.

```sh
pnpm exec turbo run build --filter=@wrongform/sdk
WRONGFORM_IMAGE=wrongform:ci-deployment node apps/admin/test/e2e/company-delivery.e2e.ts 1 --placements
```

[CI](../../.github/workflows/ci.yml) runs the command with the image built by the deployment smoke test.
