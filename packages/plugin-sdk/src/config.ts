export interface PluginConfigContext<Config = unknown> {
  platform(): Config
  forTenant(tenantId: string): Promise<Config>
}
