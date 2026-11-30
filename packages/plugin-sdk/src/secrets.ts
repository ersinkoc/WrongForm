export interface PluginSecretContext {
  get(name: string, tenantId?: string): Promise<string | null>
}
