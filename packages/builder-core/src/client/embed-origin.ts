export function normalizeEmbedOrigin(value: string): string | undefined {
  if (value.length > 512 || !/^https?:\/\/[^/?#@\s\\]+\/?$/iu.test(value)) return
  const url = URL.parse(value)
  if (url && url.hostname.length <= 253 && /^[a-z0-9.-]+$/u.test(url.hostname)) return url.origin
}
