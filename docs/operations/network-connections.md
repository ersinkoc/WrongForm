# Network connections

This inventory covers the first-party Compose and Helm deployments. A basic installation needs a browser path to the API and a private PostgreSQL connection. Optional features add the connections listed below. Use the actual hostnames and ports from your installation when applying network rules.

TCKN checks and local KMS run in the application process. Audit records use PostgreSQL and support local JSONL export.

## Inbound

| Listener | Who connects | Exposure |
| --- | --- | --- |
| WrongForm API and web application · TCP 3000 | Browsers including embedded forms, API clients, OIDC/SAML callbacks and, when enabled, SCIM clients. The editor's WebSocket also uses this listener. | Compose publishes the host port on loopback. The Helm chart exposes a cluster service for the installation's ingress. Terminate public TLS at the ingress or Caddy. |
| Caddy edge · TCP 80 and 443 | Browsers, API clients and ACME validation when configured. | The Caddy overlay binds host ports to `WRONGFORM_CADDY_BIND`, which defaults to loopback. Port 80 redirects HTML navigation on documented page routes and refuses other requests. The HTTPS listener forwards application and WebSocket traffic. |
| Queue metrics · TCP 9091 | Prometheus when Helm metrics are enabled. | Separate listener and cluster service. The chart's network policy restricts this port to the configured monitor namespace and pod labels. |
| Mailpit UI · TCP 8025 | Developers using the optional `mail` profile. | Loopback only in Compose. The SMTP listener is reached on the development container network. |

OIDC discovery and token exchange are server-initiated. SAML sign-on redirects and assertion posts travel through the browser, with signing certificates provisioned in the organization. SCIM provisioning clients call the WrongForm API with an organization token. [Federation and provisioning](../specs/phases/phase-7-enterprise.md)

## Internal services

| Source and destination | Feature and transport |
| --- | --- |
| Installation CLI, API and worker → PostgreSQL · TCP 5432 by default | Installation, application and platform roles use configured connection URLs. The same rules apply to optional read replicas and assigned databases. The database handles durable jobs and event subscriptions. Use the verified transport option for certificate and hostname checks. [Database TLS](self-hosting.md#require-verified-postgresql-tls) |
| Caddy → application · TCP 3000 and 3001 | The API uses port 3000. The private certificate-permission callback uses 3001 and checks verified custom domains. The upstream TLS overlay verifies the app certificate for both. Its relay on 3010 is local to Caddy. [Caddy configuration](../../deploy/caddy/Caddyfile) · [Upstream TLS](../../apps/docs/content/deploy/custom-domains.md) |
| PDF worker → renderer · TCP 3000 by default | The bundled renderer resides on a private network. The worker sends a Bearer token and uses only `/pdf` and `/rasterize`. The optional TLS overlay verifies the configured origin using the renderer CA. Helm restricts renderer ingress to the worker and denies renderer egress. [Renderer TLS](self-hosting.md#authenticate-the-pdf-renderer-over-https) |
| File scanning worker → ClamAV · TCP 3310 by default | Optional `INSTREAM` connection to the scanner selected by the installation. Keep clamd on a private network. Scans that cannot finish leave files quarantined. [Scanner setup](self-hosting.md#private-file-storage-and-pdf-rendering) |
| API and worker → Ollama · loopback TCP 11434 or configured private HTTPS | The installation selects one origin and address. The transport uses only `/api/tags`, `/api/show` and `/api/chat`, and requires the cloud-disabled setting. [Ollama setup](self-hosting.md#ai-providers) |

## Outbound destinations

The shared HTTP transport accepts HTTP and HTTPS, checks the host against the calling component's allowlist and connects to an approved resolved address. Redirects require explicit opt-in and each new destination is checked. Port and path restrictions belong to the calling integration. The dedicated PDF renderer and Ollama transports use an installation origin, fixed API paths and no redirects. [Outbound request evidence](../adr/1643-record-outbound-request-allowlist-evidence.md)

| Feature | Destination and selection |
| --- | --- |
| DNS | The system resolver serves host lookups. Custom-domain verification reads TXT from `_wrongform-verify.<hostname>`. The hostname comes from the organization's domain settings. |
| HTTP domain proof | Optional verification uses the selected public hostname on TCP 80 and reads only `/.well-known/wrongform-verify/<proof>`. The client checks the resolved address and rejects redirects. |
| Certificate issuance | Caddy connects to its configured ACME issuer when certificate issuance is enabled. The local test issuer operates inside Caddy. |
| OIDC | Organization settings select the issuer and any additional trusted origins. The server uses HTTPS for discovery, token exchange and signing keys. The server restricts these requests to the configured origins and disallows redirects. |
| Google Sheets | The optional organization connection uses outbound HTTPS to `oauth2.googleapis.com` and `sheets.googleapis.com`. Consent opens `accounts.google.com` in the manager’s browser. |
| SMTP | The installation can configure its mail relay. Organization-specific mail credentials can use destinations authorized by the installation relay list. Set `smtps://` for implicit TLS. Local Mailpit uses `smtp://mailpit:1025`. |
| Webhooks | Organization workflows choose an HTTPS receiver. Public addresses are permitted by default; private addresses require an installation-configured HTTPS origin and matching allowed IPs. Public receivers use TCP 443 unless the installation lists other ports. Delivery uses signed requests and rejects redirects. |
| Object storage | Optional S3 or Azure connects to the configured private bucket/container endpoint. The Azure connection string must name the final Blob endpoint because the driver refuses redirects. S3 uses the configured region and refuses region redirects. S3-compatible installations can supply a specific endpoint. A presigned download can direct an authorized browser to the storage endpoint. |
| AWS role credentials | With container credentials or EC2 instance metadata, the AWS SDK connects to the deployment's credential endpoint. The container client retries the configured address after a redirect response. With IMDSv1 fallback disabled, a redirect from the IMDSv2 token endpoint terminates credential acquisition. [AWS credential routing evidence](../adr/1163-verify-aws-container-credential-routing.md) |
| Antivirus definitions | When the ClamAV profile is active, FreshClam retrieves definitions through its configured update source. The upload bytes go to clamd. |
| HTTP telemetry | `telemetry.otlpEndpoint` selects an optional HTTP(S) collector. The API posts to `/v1/traces` and `/v1/metrics` under that endpoint. The OTLP exporter rejects redirects. This is separate from scraping the private Helm metrics port. |

Set `WRONGFORM_GOOGLE_SHEETS_CLIENT_ID` and `WRONGFORM_GOOGLE_SHEETS_CLIENT_SECRET` on the API and worker, or supply `googleSheets.clientId` and `googleSheets.clientSecret` in their mounted installation configuration secret. Register `https://<installation>/api/v1/tenant/google-sheets/oauth/callback` as the web OAuth client redirect URI. Use the same HTTPS origin for `WRONGFORM_PUBLIC_URL`. Keep callback query parameters out of proxy access logs. In organization **Settings → Plugins**, choose **Connect Google Sheets** and enter the link or ID of a spreadsheet authorized for the OAuth app’s `drive.file` scope. The same screen shows the connected file and the grid tabs after consent. In the form details, choose a tab and order the fields in **Google Sheets mapping**. Keep the first row for headings. Delivery writes the response ID in column A and the mapped public values in subsequent columns. The worker retries temporary Google errors against the same assigned row. Pausing the mapping stops delivery and preserves the spreadsheet’s existing rows. [Google Sheets API endpoints](../specs/07-api.md#google-sheets-kuruluş-bağlantısı-faz-8)

For a delivery that exhausts its retries while its mapping is still active, the organization audit log records `integration.google_sheets_delivery_failed` with the reason `retry_exhausted`, the response identifier and its event reference. A permanent provider refusal uses the reason `provider_rejected`.

### Packaged plugin grants

The kernel checks these named host permissions for plugin HTTP requests. The shared transport rejects redirects unless the caller explicitly requests `follow`, and checks the destination again at every hop. The bundled plugin callers use `redirect: 'error'`. Additional installed plugins need their approved destinations recorded for the specific deployment. [Deployment lockfile](../../deploy/wrongform.plugins.lock.json) · [Redirect policy](../adr/1160-require-explicit-outbound-redirects.md)

| Plugin | Grant | Use |
| --- | --- | --- |
| `ai-anthropic` | `network:api.anthropic.com` | Anthropic model requests. |
| `ai-openai` | `network:api.openai.com` | OpenAI model requests. |
| `ai-openai` | `network:openrouter.ai` | OpenRouter model requests. |
| `ai-openai` | `network:api.deepseek.com` | DeepSeek model requests. |
| `ai-openai` | `network:api.z.ai` | Z.ai model requests. |
| `notify-slack` | `network:hooks.slack.com` | Opted-in Slack notices with response or task references. |
| `notify-sms-netgsm` | `network:ext-api.netgsm.com.tr` | Netgsm message delivery. |
| `notify-sms-twilio` | `network:api.twilio.com` | Twilio message delivery. |
| `payment-iyzico` | `network:api.iyzipay.com` | Open live hosted checkout, verify the payment, and read and submit refunds with the organization’s live credentials. |
| `payment-iyzico` | `network:sandbox-api.iyzipay.com` | Open sandbox hosted checkout, verify the test payment, and read and submit test refunds with the organization’s sandbox credentials. |
| `payment-stripe` | `network:api.stripe.com` | Create Checkout Sessions and read the matching payment and charge using the enabled organization's Stripe credential. |

When `maps` is configured, the API also connects to the HTTPS hosts of its `tileUrl` and `searchUrl`. It sends tile numbers, the search text a respondent submits and the installation's public URL. No map host is contacted by default. [Map setup](self-hosting.md#maps)

Stripe's hosted payment page opens in the participant's browser at `checkout.stripe.com`. It returns to the installation's fixed HTTPS checkout return page. Form answers and WrongForm session credentials stay with the original form tab. [Stripe checkout design](../adr/1396-keep-respondent-checkout-in-the-form-session.md)

For Stripe Checkout, open the organization's **Settings → Plugins**, enable **Stripe Checkout**, and save the organization's Stripe API key. The initial setting is test mode. The installation's public URL must use HTTPS. Editors can then add a **Stripe payment** field and set its amount expression and capture mode.

For payment notifications, configure Stripe's webhook endpoint as `https://<installation>/api/public/v1/payments/<organization-id>/payment-stripe/webhook` and save its signing secret in the organization plugin settings. Select `checkout.session.completed`, `checkout.session.async_payment_failed`, `payment_intent.succeeded`, `payment_intent.payment_failed` and `charge.refunded`. Use the same test or live mode for the key and webhook. [Stripe notification design](../adr/1397-verify-stripe-payment-notifications.md)

For iyzico, enable **iyzico Checkout** in the organization plugin settings and save the API and secret keys for the selected mode. Sandbox is the initial mode. Set the installation's public HTTPS URL. Add an iyzico payment field in the form editor. In **Field options → Buyer details**, select the sensitive source fields for the eight buyer details, apply the options, and publish the form. [Checkout setup design](../adr/1452-bundle-the-iyzico-checkout-provider.md)

For iyzico payment notifications, configure `https://<installation>/api/public/v1/payments/<organization-id>/payment-iyzico/webhook` for the selected merchant environment. Enable HPP V3 signing with iyzico. WrongForm verifies the signature with that environment's existing merchant secret and confirms the status directly with iyzico. [iyzico webhook guide](https://docs.iyzico.com/en/advanced/webhook) · [Notification design](../adr/1454-verify-iyzico-hosted-payment-notifications.md)

Organization managers can open the captured response in the inbox and confirm a refund in the payment tab. The same merchant account must have access to Transaction Details so WrongForm can verify the remaining balance. If the refund response is lost, use **Check status** on the reserved refund in that tab. The record stays reserved until WrongForm can confirm the original refund. [iyzico refund design](../adr/1455-connect-iyzico-administrator-refunds.md) · [Refund status checks](../adr/1456-reconcile-single-attempt-refunds.md)

Use the enabled rows to set deployment firewall rules. Helm can enforce separate API and worker egress rules, including a scoped worker exception to the release renderer. Installation-specific rules cover Compose, the proxy and auxiliary services. Allow package and image registry connections for the build or provisioning machines when they need to fetch dependencies or images. [Helm egress guide](../../deploy/helm/wrongform/README.md#restrict-api-and-worker-egress) · [Self-hosting guide](self-hosting.md)
