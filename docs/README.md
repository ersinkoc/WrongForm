# Documentation

## Run WrongForm

| Topic | Guide |
| --- | --- |
| First installation on your machine | [Get started](../README.md#get-started-with-docker-compose) |
| Servers, updates, email, storage, PDF, backups | [Self-hosting](operations/self-hosting.md) |
| NineDeploy or a single container | [NineDeploy](operations/ninedeploy.md) |
| Kubernetes | [Helm chart](../deploy/helm/wrongform/README.md) |
| Form hostnames, HTTPS and reverse proxies | [Custom domains](../apps/docs/content/deploy/custom-domains.md) |
| Ports and outbound destinations | [Network connections](operations/network-connections.md) |
| Test payments before you accept them | [Stripe](operations/stripe-sandbox.md) · [iyzico](operations/iyzico-sandbox.md) |

## Use WrongForm

The user guide is part of the documentation site. [Open it from a checkout](../README.md#documentation), or read about putting a form on your website in [Embed a form](../apps/docs/content/form-embedding.md).

## Connect other systems

- [HTTP API types](../apps/docs/content/api/openapi.md) and [TypeScript SDK](../apps/docs/content/api/sdk.md)
- [Webhooks](../apps/docs/content/api/webhooks.md)
- [AI assistants with MCP](operations/mcp.md)
- [n8n](../integrations/n8n-nodes-wrongform/README.md)

## Security and privacy

- [Sign-in and account recovery](security/authentication.md)
- [Data protection](security/data-protection.md) and [cryptography](security/cryptography.md)
- [File uploads](security/file-uploads.md), [resource limits](security/resource-budgets.md) and [browser responses](security/browser-responses.md)
- [OWASP ASVS evidence and open requirements](security/asvs.md)
- [Dependency maintenance](security/dependency-maintenance.md) and [authorization evidence](security/authorization-evidence.md)

## Write plugins

- [Plugin SDK reference](specs/06-plugin-sdk.md) and [versioning](plugin-sdk/versioning.md)
- [Administration pages](plugin-sdk/admin-pages.md), [builder panels](plugin-sdk/builder-panels.md), [dashboard widgets](plugin-sdk/dashboard-widgets.md) and [inbox actions](plugin-sdk/inbox-actions.md)

## Work on WrongForm

- [Contributing](../CONTRIBUTING.md)
- [Specifications](specs/00-overview.md) and [decision records](adr/). Most are in Turkish.
- [Release checklist](release/1.0-checklist.md), [release verification](release/verification.md) and [PDF signature review](operations/pades-reader-verification.md)
- [AI evaluation results](ai-evals/)
