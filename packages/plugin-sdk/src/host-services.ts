import type { EventData } from './events.js'
import type { VldSchema } from './types.js'

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS'

export interface PluginRouteContext<Body = unknown> {
  readonly tenantId: string | null
  readonly params: Readonly<Record<string, string>>
  readonly body: Body
  readonly signal: AbortSignal
}

export type RouteHandler<Body = unknown> = (request: Request, context: PluginRouteContext<Body>) => Response | Promise<Response>

export interface PluginRouteOptions<Body = unknown> {
  readonly auth: 'admin' | 'apiKey' | 'public'
  readonly permission?: string
  readonly bodySchema?: VldSchema<Body>
}

export interface PluginHttpContext {
  route<Body = unknown>(
    method: HttpMethod,
    path: string,
    handler: RouteHandler<NoInfer<Body>>,
    options: PluginRouteOptions<Body>,
  ): void
}

export type AuthRouteRegistrar = PluginHttpContext

export interface PasswordCredentials {
  readonly email: string
  readonly password: string
}

export interface PasswordVerifier {
  verify(credentials: PasswordCredentials): Promise<string | null>
}

export interface TotpSessionProof {
  readonly token: string
  readonly csrfToken: string
}

export interface TotpEnrollment {
  readonly secret: string
  readonly uri: string
  readonly expiresAt: string
}

export interface TotpConfirmation extends TotpSessionProof {
  readonly recoveryCodes: readonly string[]
}

export interface TotpProvider {
  setup(proof: TotpSessionProof): Promise<TotpEnrollment>
  confirm(proof: TotpSessionProof, code: string): Promise<TotpConfirmation>
  verify(proof: TotpSessionProof, challengeId: string, response: string): Promise<TotpSessionProof>
  remove?(proof: TotpSessionProof, code: string): Promise<void>
}

export type MagicLinkDestination = 'organization' | 'platform'

export interface MagicLinkOrigin {
  readonly ip?: string | null
  readonly userAgent?: string | null
}

export interface MagicLinkSession extends TotpSessionProof {
  readonly id: string
  readonly mfaPending: boolean
  readonly destination?: MagicLinkDestination
  readonly returnTo?: string
}

export interface MagicLinkIdentity {
  issue(email: string, destination?: MagicLinkDestination, returnTo?: string): Promise<{ readonly recipient: string; readonly locale: string; readonly url: string } | null>
  redeem(token: string, origin: MagicLinkOrigin): Promise<MagicLinkSession | null>
}

export interface MagicLinkProvider extends Pick<MagicLinkIdentity, 'redeem'> {
  request(email: string, destination?: MagicLinkDestination, returnTo?: string): Promise<void>
}

export interface PasskeyScope {
  readonly challenge: string
  readonly rpId: string
}

export interface PasskeyRegistration extends PasskeyScope {
  readonly userId: string
  readonly userName: string
  readonly displayName: string
  readonly excludedCredentials: readonly string[]
}

export interface PasskeyCredential {
  readonly id: string
  readonly publicKey: Uint8Array
  readonly counter: number
}

export interface PasskeyVerification extends PasskeyScope {
  readonly origin: string
  readonly response: unknown
}

export interface PasskeyProvider {
  registrationOptions(input: PasskeyRegistration): Promise<Readonly<Record<string, unknown>>>
  verifyRegistration(input: PasskeyVerification): Promise<PasskeyCredential | null>
  authenticationOptions(input: PasskeyScope & { readonly allowedCredentials?: readonly string[] }): Promise<Readonly<Record<string, unknown>>>
  verifyAuthentication(input: PasskeyVerification & { readonly credential: PasskeyCredential }): Promise<number | null>
}

export interface OidcClientConfiguration {
  readonly issuer: string
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly scopes: readonly string[]
  readonly trustedOrigins?: readonly string[]
}

export interface OidcProof {
  readonly state: string
  readonly nonce: string
}

export interface VerifiedOidcIdentity {
  readonly issuer: string
  readonly subject: string
  readonly claims: Readonly<Record<string, unknown>>
  readonly authenticatedAt?: Date
}

export type OidcTransport = (target: URL, init: RequestInit) => Promise<Response>

export interface OidcProvider {
  authorizationUrl(config: OidcClientConfiguration, proof: OidcProof & { readonly codeChallenge: string; readonly reauthenticate?: boolean },
    fetch: OidcTransport): Promise<string>
  verifyCallback(config: OidcClientConfiguration, proof: OidcProof & {
    readonly codeVerifier: string; readonly callbackUrl: string; readonly reauthenticationStartedAt?: Date
  },
    fetch: OidcTransport): Promise<VerifiedOidcIdentity | null>
}

export interface SamlServiceProvider {
  readonly entityId: string
  readonly callbackUrl: string
}

export interface SamlClientConfiguration extends SamlServiceProvider {
  readonly identityProviderId: string
  readonly entryPoint: string
  readonly certificates: readonly string[]
}

export interface VerifiedSamlIdentity {
  readonly issuer: string
  readonly subject: string
  readonly attributes: Readonly<Record<string, string | readonly string[]>>
  readonly authenticatedAt?: Date
}

export interface SamlProvider {
  metadata(config: SamlServiceProvider): string
  start(config: SamlClientConfiguration, relayState: string, options?: { readonly reauthenticate?: boolean }): Promise<{ readonly url: string; readonly requestId: string }>
  verify(config: SamlClientConfiguration, proof: {
    readonly response: string; readonly requestId: string; readonly startedAt: Date; readonly reauthenticate?: boolean
  }): Promise<VerifiedSamlIdentity | null>
  verifyPortal?(config: SamlClientConfiguration, response: string): Promise<(VerifiedSamlIdentity & {
    readonly assertionId: string
    readonly validUntil: Date
  }) | null>
}

export type ScimResource = 'User' | 'Group'
export type ScimDiscoveryCollection = 'ServiceProviderConfig' | 'ResourceTypes' | 'Schemas'

export type ScimInputError = 'invalidFilter' | 'invalidSyntax' | 'invalidPath' | 'invalidValue' | 'mutability' | 'noTarget'
export type ScimInput<Value> = { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly type: ScimInputError; readonly detail: string }

export interface ScimUserInput {
  readonly userName: string
  readonly active: boolean
  readonly displayName?: string
  readonly externalId?: string
}

export type ScimUserChange = { readonly field: 'active'; readonly value: boolean }
  | { readonly field: 'displayName' | 'externalId'; readonly value: string | null }

export interface ScimUserRecord {
  readonly id: string
  readonly userName: string
  readonly active: boolean
  readonly displayName: string | null
  readonly externalId: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface ScimPageQuery {
  readonly startIndex: number
  readonly count: number
  readonly filter: string | null
}

export interface ScimUserProtocol {
  readList(parameters: URLSearchParams): ScimInput<ScimPageQuery>
  readUser(input: unknown): ScimInput<ScimUserInput>
  readPatch(input: unknown): ScimInput<readonly ScimUserChange[]>
  writeUser(record: ScimUserRecord, base: string): Readonly<Record<string, unknown>>
  writeList(page: { readonly items: readonly ScimUserRecord[]; readonly totalResults: number; readonly startIndex: number },
    base: string): Readonly<Record<string, unknown>>
}

export interface ScimGroupInput {
  readonly displayName: string
  readonly externalId?: string
  readonly members: readonly string[]
}

export type ScimGroupChange = { readonly field: 'displayName'; readonly value: string }
  | { readonly field: 'members'; readonly operation: 'add' | 'replace' | 'remove'; readonly ids: readonly string[] }

export interface ScimGroupRecord {
  readonly id: string
  readonly displayName: string
  readonly externalId: string | null
  readonly members: readonly string[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface ScimGroupProtocol {
  readList(parameters: URLSearchParams): ScimInput<ScimPageQuery>
  readGroup(input: unknown): ScimInput<ScimGroupInput>
  readPatch(input: unknown): ScimInput<readonly ScimGroupChange[]>
  writeGroup(record: ScimGroupRecord, base: string): Readonly<Record<string, unknown>>
  writeList(page: { readonly items: readonly ScimGroupRecord[]; readonly totalResults: number; readonly startIndex: number },
    base: string): Readonly<Record<string, unknown>>
}

export interface ScimDiscovery {
  readonly users?: ScimUserProtocol
  readonly groups?: ScimGroupProtocol
  read(options: {
    readonly base: string
    readonly collection: ScimDiscoveryCollection
    readonly resources: readonly ScimResource[]
    readonly id?: string
  }): Readonly<Record<string, unknown>> | null
}

export interface AuthProviderDef<Config = unknown> {
  readonly name: string
  readonly kind: 'primary' | 'mfa' | 'provisioning'
  readonly configSchema?: VldSchema<Config>
  readonly routes?: (registrar: AuthRouteRegistrar) => void
  readonly password?: PasswordVerifier
  readonly totp?: TotpProvider
  readonly magicLink?: MagicLinkProvider
  readonly passkey?: PasskeyProvider
  readonly oidc?: OidcProvider
  readonly saml?: SamlProvider
  readonly scim?: ScimDiscovery
  readonly loginUi?: string
}

export interface PluginNetContext {
  fetch(url: string, init?: RequestInit & { readonly timeoutMs?: number; readonly stream?: boolean }): Promise<Response>
}

export interface WebhookPost {
  readonly webhookId: string
  readonly deliveryId: string
  readonly eventType: string
  readonly timestamp: string
  readonly signature: string
  readonly body: string
}

export interface WebhookSend extends Omit<WebhookPost, 'signature'> {
  readonly endpoint: string
  readonly secret: string
}

export interface WebhookPostResult {
  readonly status: number
  readonly elapsedMs: number
}

export type PluginWebhookSender = (delivery: WebhookSend, signal: AbortSignal) => Promise<WebhookPostResult>

export interface PluginWebhookTransport {
  registerSender(send: PluginWebhookSender): void
  post(endpoint: string, delivery: WebhookPost, signal?: AbortSignal): Promise<WebhookPostResult>
}

export type SqlValue = EventData | Date | Uint8Array | bigint
export type SqlRow = Readonly<Record<string, unknown>>
export type SqlTag = (parts: TemplateStringsArray, ...values: readonly SqlValue[]) => Promise<readonly SqlRow[]>

export interface PluginDbContext {
  readonly sql: SqlTag
  transaction<Result>(run: (sql: SqlTag) => Promise<Result>): Promise<Result>
}

export interface PluginLogger {
  debug(fields: Readonly<Record<string, unknown>>, message: string): void
  info(fields: Readonly<Record<string, unknown>>, message: string): void
  warn(fields: Readonly<Record<string, unknown>>, message: string): void
  error(fields: Readonly<Record<string, unknown>>, message: string): void
}
