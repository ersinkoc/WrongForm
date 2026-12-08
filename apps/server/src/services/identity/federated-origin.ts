export function supportsFederatedSignIn(origin: URL): boolean {
  return origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost')
}
