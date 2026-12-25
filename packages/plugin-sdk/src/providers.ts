import type { EvaluationScope, ExprFunctionDef, FieldData, FormState } from '@wrongform/engine'
import type { FieldPrintValue, FormSchema, FormValues, PrintSettings, Text } from '@wrongform/schema'
import type { PdfLayoutEditorForm } from './builder.js'
import type { EventData } from './events.js'
import type { NotifyMessage, NotifyResult } from './facades.js'
import type { MapAttribution, MapPlace, MapTile } from './runtime.js'
import type { VldSchema } from './types.js'

export interface StorageDriver {
  put(key: string, body: ReadableStream<Uint8Array>, meta: { readonly size: number; readonly mime: string }): Promise<void>
  append?(key: string, body: ReadableStream<Uint8Array>, offset: number): Promise<void>
  get(key: string, range?: { readonly start: number; readonly end: number }): Promise<ReadableStream<Uint8Array>>
  head(key: string): Promise<{ readonly size: number } | null>
  /** Streams matching object keys and sizes in ascending key order. */
  list?(prefix: string): AsyncIterable<{ readonly key: string; readonly size: number }>
  delete(key: string): Promise<void>
  presignGet?(key: string, options: {
    readonly expiresInSeconds: number
    readonly filename: string
    readonly disposition: 'inline' | 'attachment'
  }): Promise<string>
}

export interface StorageAdapterDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  create(config: NoInfer<Config>): StorageDriver
}

export interface ScannerDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  scan(stream: ReadableStream<Uint8Array>, config: NoInfer<Config>): Promise<{ readonly clean: boolean; readonly signature?: string }>
}

export type ClamAvScan = ScannerDef<{ readonly host: string; readonly port: number }>['scan']

export interface ExportColumn {
  readonly key: string
  readonly label: Text
  readonly format?: 'date' | 'datetime'
}

export type ExportRow = Readonly<Record<string, EventData>>

export interface ExportFile {
  readonly filename: string
  readonly body: ReadableStream<Uint8Array>
}

export interface ExportTable {
  readonly name: string
  readonly columns: readonly ExportColumn[]
  readonly rows: AsyncIterable<ExportRow>
}

export type ExportDeflate = (source: AsyncIterable<Uint8Array>) => AsyncIterable<Uint8Array>

export interface ExportWriteInput {
  readonly columns: readonly ExportColumn[]
  readonly rows: AsyncIterable<ExportRow>
  readonly files?: AsyncIterable<ExportFile>
  readonly tables?: AsyncIterable<ExportTable>
  readonly locale?: string
  readonly options?: unknown
}

export interface ExportFormatDef {
  readonly name: string
  readonly label: Text
  readonly mime: string
  readonly extension: string
  write(input: ExportWriteInput, out: WritableStream<Uint8Array>): Promise<void>
}

export interface NotifyContext {
  readonly tenantId: string | null
  readonly signal: AbortSignal
}

export interface NotifyChannelDef<Config = unknown, Recipient = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  readonly recipientSchema: VldSchema<Recipient>
  send(message: NotifyMessage<NoInfer<Recipient>>, config: NoInfer<Config>, context: NotifyContext): Promise<NotifyResult>
}

export type PaperSize = NonNullable<PrintSettings['paper']>
export type PaperOrientation = NonNullable<PrintSettings['orientation']>
export type Margins = NonNullable<PrintSettings['marginsMm']>

export interface PrintModel {
  readonly tenant: { readonly name: string; readonly logoUrl?: string }
  readonly form: { readonly title: string; readonly version: number; readonly locale: string }
  readonly submission: { readonly id: string; readonly number: number; readonly createdAt: string; readonly status: string; readonly statusLabel: string }
  readonly schema: FormSchema
  readonly values: Readonly<FormValues>
  readonly state: FormState
  readonly fieldData?: FieldData
  readonly verify?: { readonly code: string; readonly url: string }
  readonly options: {
    readonly showEmpty: boolean
    readonly paper: PaperSize
    readonly orientation: PaperOrientation
    readonly marginsMm: Margins
  }
}

export interface PdfRenderInput {
  readonly html: string
  readonly assets: Readonly<Record<string, Uint8Array>>
  readonly paper: PaperSize
  readonly orientation: PaperOrientation
  readonly marginsMm: Margins
  readonly headerHtml?: string
  readonly firstPageHeaderHtml?: string
  readonly footerHtml?: string
  readonly metadataAt?: string
}

export interface PdfRendererDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  render(input: PdfRenderInput, config: NoInfer<Config>, signal?: AbortSignal): Promise<Uint8Array>
  rasterize?(pdf: Uint8Array, options: PdfRasterOptions, config: NoInfer<Config>, signal?: AbortSignal): Promise<readonly PdfRasterPage[]>
}

export interface PdfRasterOptions {
  readonly pages?: readonly number[]
  readonly dpi: number
  readonly maxSourcePages?: number
  readonly maxDimension?: number
}

export interface PdfRasterPage {
  readonly page: number
  readonly png: Uint8Array
  readonly widthPt: number
  readonly heightPt: number
}

export interface PdfRendererTransport {
  render(input: PdfRenderInput, signal?: AbortSignal): Promise<Uint8Array>
  rasterize(pdf: Uint8Array, options: PdfRasterOptions, signal?: AbortSignal): Promise<readonly PdfRasterPage[]>
}

export interface PdfElementMetadata<Props = unknown> {
  readonly name: string
  readonly label: Text
  readonly icon: string
  readonly propsSchema: VldSchema<Props>
  readonly defaultProps: NoInfer<Props>
}

export interface PdfElementRenderModel extends EvaluationScope, Pick<PrintModel, 'tenant' | 'form' | 'submission' | 'options'> {}

export interface PdfElementDef<Props = unknown> extends PdfElementMetadata<Props> {
  render(props: NoInfer<Props>, model: PdfElementRenderModel): string | Promise<string>
}

export interface PdfLayoutAssets {
  readonly publishedFileIds: readonly string[]
  readonly tenantLogo: boolean
  readonly verification: boolean
}

export interface PdfLayoutImage {
  readonly path: string
  readonly alt: string
  readonly inline?: string
}

export interface PdfLayoutRenderSource extends PdfElementRenderModel {
  readonly defaultLocale: string
  readonly direction: 'ltr' | 'rtl'
  readonly functions: ReadonlyMap<string, ExprFunctionDef>
  readonly assets: PdfRenderInput['assets']
  readonly verificationUrl?: string
  readonly tenantLogo?: PdfLayoutImage
  readonly signal?: AbortSignal
  readField(key: string, scope: EvaluationScope): { readonly label: string; readonly value: FieldPrintValue } | undefined
  readPublishedImage(id: string): PdfLayoutImage | undefined
  readFieldImage(key: string, scope: EvaluationScope, use: 'image' | 'signature'): PdfLayoutImage | undefined
  encodeQr(text: string): { readonly size: number; readonly modules: Uint8Array } | undefined
  renderElement(name: string, props: Record<string, unknown>, scope: EvaluationScope): string | Promise<string>
}

export interface PdfLayoutDef<Definition = unknown> {
  readonly name: string
  readonly definitionSchema: VldSchema<Definition>
  validatePublication?(definition: NoInfer<Definition>): boolean
  prepareGeneration?(form: PdfLayoutEditorForm): {
    readonly schema: VldSchema<unknown>
    toDefinition(input: unknown): NoInfer<Definition>
  }
  plan(definition: NoInfer<Definition>): PdfLayoutAssets
  render(definition: NoInfer<Definition>, source: PdfLayoutRenderSource): PdfRenderInput | Promise<PdfRenderInput>
}

export type PdfOverlayFontFamily = 'sans' | 'serif' | 'mono'

export interface PdfOverlayField {
  readonly name: string
  readonly kind: 'text' | 'checkbox' | 'choice' | 'unsupported'
  readonly readOnly: boolean
  readonly options?: readonly string[]
  readonly suggestedKey?: string
}

export interface PdfOverlayCandidate {
  readonly key: string
  readonly label?: string
}

export interface PdfOverlayInfo {
  readonly pages: readonly { readonly index: number; readonly widthPt: number; readonly heightPt: number }[]
  readonly fields: readonly PdfOverlayField[]
}

export interface PdfOverlayPlan {
  readonly baseFileId: string
  readonly fontFamily: PdfOverlayFontFamily
  readonly verification: boolean
}

export interface PdfOverlayImage {
  readonly bytes: Uint8Array
  readonly mime: 'image/png' | 'image/jpeg'
}

export interface PdfOverlayRenderSource extends EvaluationScope {
  readonly source: Uint8Array
  readonly fonts: Partial<Readonly<Record<PdfOverlayFontFamily, Uint8Array>>>
  readonly locale: string
  readonly functions: ReadonlyMap<string, ExprFunctionDef>
  readonly verificationUrl?: string
  readonly signal: AbortSignal
  readonly display: (key: string) => string | null | undefined
  readonly readImage: (key: string) => PdfOverlayImage | undefined | Promise<PdfOverlayImage | undefined>
  readonly encodeQr: PdfLayoutRenderSource['encodeQr']
}

export interface PdfOverlayDef<Definition = unknown> {
  readonly name: string
  readonly definitionSchema: VldSchema<Definition>
  inspect(source: Uint8Array, candidates: readonly PdfOverlayCandidate[], signal: AbortSignal): Promise<PdfOverlayInfo>
  preview(source: Uint8Array, page: number, signal: AbortSignal): Promise<Uint8Array>
  plan(definition: NoInfer<Definition>): PdfOverlayPlan
  validateSource?(definition: NoInfer<Definition>, source: Uint8Array, signal: AbortSignal): Promise<boolean>
  render(definition: NoInfer<Definition>, source: PdfOverlayRenderSource): Promise<Uint8Array>
}

export interface KmsProviderDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  wrap(dek: Uint8Array, config: NoInfer<Config>, keyRef: string): Promise<Uint8Array>
  unwrap(wrapped: Uint8Array, config: NoInfer<Config>, keyRef: string): Promise<Uint8Array>
}

export interface PaymentIntentInput {
  readonly amountMinor: number
  readonly currency: string
  readonly description: string
  readonly reference: string
  readonly mode: 'capture' | 'authorize'
  readonly returnUrl?: string
  /** Explicitly mapped, validated values from the published form. Available only during creation. */
  readonly checkoutData?: Readonly<Record<string, string>>
  readonly customer?: { readonly email?: string; readonly name?: string }
}

export interface PaymentIntent {
  readonly intentId: string
  readonly client: { readonly kind: 'secret'; readonly value: string } | { readonly kind: 'redirect'; readonly url: string }
  readonly expiresAt: string
}

export interface PaymentRefundInput {
  readonly reference: string
  readonly amountMinor: number
  readonly currency: string
}

export interface PaymentRefundResult {
  readonly refundId: string
  readonly amountMinor: number
  readonly currency: string
  readonly status: 'pending' | 'succeeded' | 'failed'
}

export interface PaymentRefunds {
  refundable(intentId: string, signal: AbortSignal): Promise<{
    readonly capturedMinor: number
    readonly refundedMinor: number
    readonly currency: string
  } | null>
  /** Defaults to true. Set false when create lacks an upstream idempotency guarantee. */
  readonly createIsIdempotent?: boolean
  /** When idempotent, use input.reference as a provider idempotency key for at least 24 hours. */
  create(intentId: string, input: PaymentRefundInput, signal: AbortSignal): Promise<PaymentRefundResult>
  read(intentId: string, refundId: string, signal: AbortSignal): Promise<PaymentRefundResult>
  /** Read a confirmed single-attempt refund by its original create reference without sending another refund. */
  reconcile?(intentId: string, reference: string, signal: AbortSignal): Promise<(PaymentRefundResult & { readonly status: 'succeeded' }) | null>
}

export interface PaymentCheckoutAccount {
  /** Private, stable account and configuration generation identifier. */
  readonly binding: string
  /** Defaults to true. Set false when create lacks an upstream idempotency guarantee. */
  readonly createIsIdempotent?: boolean
  /** When idempotent, use input.reference as a provider idempotency key for at least 24 hours. */
  createIntent(input: PaymentIntentInput, signal: AbortSignal): Promise<PaymentIntent>
  /** Return captured funds or the currently capturable authorization, in minor units. */
  getIntent(intentId: string, signal: AbortSignal): Promise<{
    readonly status: 'pending' | 'authorized' | 'captured' | 'failed' | 'cancelled'
    readonly amountMinor: number
    readonly currency: string
  }>
  readonly refunds?: PaymentRefunds
}

export type PaymentProviderWebhookResult =
  | { readonly kind: 'invalid' | 'ignored' }
  | {
    readonly kind: 'verified'
    readonly binding: string
    readonly deliveryId: string
    readonly paymentId: string
    readonly providerIntentId: string
    readonly status: 'captured' | 'failed' | 'refunded'
    readonly amountMinor: number
    readonly originalAmountMinor: number
    readonly currency: string
  }

export interface PaymentProviderDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  readonly currencies: readonly string[]
  /** Required checkout data keys. Forms map each key to a sensitive field ID. */
  readonly checkoutDataKeys?: readonly string[]
  /** Validate projected checkout data before the host reserves a payment. */
  readonly checkoutDataSchema?: VldSchema<unknown>
  /** Bind operations to the same local configuration and credential snapshot before upstream I/O. */
  checkoutAccount(config: NoInfer<Config>, signal: AbortSignal): Promise<PaymentCheckoutAccount>
  handleWebhook?(request: Request, config: NoInfer<Config>, now: Date): Promise<PaymentProviderWebhookResult>
  readonly runtimeComponent: string
}

export interface PdfRect {
  readonly xPt: number
  readonly yPt: number
  readonly wPt: number
  readonly hPt: number
}

export interface SigningProviderDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  sign(pdf: Uint8Array, input: {
    readonly reason: string
    readonly location?: string
    readonly signerName?: string
    readonly visible?: { readonly page: number; readonly rect: PdfRect }
  }, config: NoInfer<Config>, signal: AbortSignal): Promise<Uint8Array>
}

export class SigningIdentityUnavailableError extends Error {
  override readonly name = 'SigningIdentityUnavailableError'
}

export interface MapProviderDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  /** Credit that stays visible on the map. */
  attribution(config: NoInfer<Config>): MapAttribution
  maxZoom(config: NoInfer<Config>): number
  /**
   * Address of one PNG, JPEG or WebP tile. The server sends the request itself, so the provider needs no network
   * permission. Every address of a provider must stay on the HTTPS host that its configuration selects.
   */
  tileUrl(tile: MapTile, config: NoInfer<Config>): string
  /** Leaves out the place search when the configuration has no search service. */
  search?(config: NoInfer<Config>): MapSearchDef | undefined
}

export interface MapSearchDef {
  /** Shortest time between two requests of one server process. */
  readonly minIntervalMs: number
  url(query: { readonly text: string; readonly locale: string; readonly limit: number }): string
  /** Reads the JSON answer. The server drops places outside the coordinate range. */
  places(body: unknown): readonly MapPlace[]
}
