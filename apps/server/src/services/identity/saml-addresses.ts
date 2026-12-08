export const samlPublicPath = '/api/v1/auth/saml'

export function samlServiceProvider(canonical: URL, tenantId: string, providerId: string) {
  return {
    entityId: `urn:wrongform:saml:${tenantId}:${providerId}`,
    callbackUrl: new URL(`${samlPublicPath}/${providerId}/acs`, canonical).href,
  }
}

export function samlMetadataUrl(canonical: URL, tenantSlug: string, providerId: string): string {
  const endpoint = new URL(`${samlPublicPath}/${providerId}/metadata`, canonical)
  endpoint.searchParams.set('tenant', tenantSlug)
  return endpoint.href
}
