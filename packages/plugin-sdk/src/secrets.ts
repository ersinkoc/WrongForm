export type TenantSecretValidator = (value: string, signal: AbortSignal) => boolean | Promise<boolean>

export interface PluginSecretContext {
  get(name: string, tenantId?: string): Promise<string | null>
}
