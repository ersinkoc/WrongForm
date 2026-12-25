const ids = ['ai-anthropic', 'ai-ollama', 'ai-openai', 'ai-pii-guard', 'analytics', 'antiabuse', 'antivirus-clamav', 'audit', 'auth-magic-link', 'auth-oidc', 'auth-passkey', 'auth-password', 'auth-saml', 'auth-scim', 'auth-totp', 'core-display', 'core-fields', 'core-functions', 'core-lints', 'core-validators', 'exports-core', 'kms-local', 'locale-de', 'locale-ee', 'locale-en', 'locale-tr', 'map-osm', 'mcp', 'notify-slack', 'notify-sms-netgsm', 'notify-sms-twilio', 'notify-smtp', 'notify-teams', 'payment-iyzico', 'payment-stripe', 'pdf-chromium', 'pdf-designer', 'pdf-overlay', 'signing-pades', 'storage-azure', 'storage-local', 'storage-s3', 'webhooks', 'workflow-core-steps'] as const

export function firstPartyCorePackages(): ReadonlyMap<string, string> {
  return new Map(ids.map(id => [id, `@wrongform/plugin-${id}`]))
}
