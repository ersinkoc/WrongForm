export interface PluginKvContext {
  get<Value = unknown>(key: string): Promise<Value | null>
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>
  delete(key: string): Promise<void>
}
