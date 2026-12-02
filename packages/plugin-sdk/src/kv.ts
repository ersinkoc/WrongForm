export interface PluginKvContext {
  get<Value = unknown>(key: string): Promise<Value | null>
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>
  /** Writes only when the key is missing or expired. Returns true if this call wrote the value. */
  setIfAbsent(key: string, value: unknown, ttlSeconds?: number): Promise<boolean>
  delete(key: string): Promise<void>
}
