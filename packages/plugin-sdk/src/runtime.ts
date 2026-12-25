import type { FieldData, NodeState } from '@wrongform/engine'
import type { DisplayNode, FieldNode, FileRef, Option, Text } from '@wrongform/schema'
import type { FormContributionRegistries } from './define.js'
import type { NamedComponentRegistry } from './extensions.js'
import type { ClientComponent, LocaleRegistry, PluginSetup } from './types.js'

export interface UploadApi {
  upload(file: File, options?: {
    readonly signal?: AbortSignal
    readonly onProgress?: (loaded: number, total: number) => void
    readonly retainLocalPreview?: boolean
    readonly waitForScan?: boolean
    readonly onScanPending?: () => void
    readonly replaceFileId?: string
  }): Promise<FileRef>
  cancel?(file: File): Promise<void>
  remove?(fileId: string): Promise<void>
  localPreview?(fileId: string): Blob | undefined
  discardLocalPreview?(fileId: string): void
}

export interface MapTile {
  readonly z: number
  readonly x: number
  readonly y: number
}

export interface MapPlace {
  readonly label: string
  readonly latitude: number
  readonly longitude: number
}

export interface MapAttribution {
  readonly text: string
  readonly url?: string | undefined
}

/** The map of the installation. Requests go through the server, so the map service sees neither the respondent nor a key in the page. */
export interface MapApi {
  readonly attribution: MapAttribution
  readonly maxZoom: number
  tile(tile: MapTile, signal: AbortSignal): Promise<Blob>
  search?(text: string, signal: AbortSignal): Promise<readonly MapPlace[]>
}

export interface FieldRendererProps<Props, Value> {
  readonly node: FieldNode
  readonly props: Props
  readonly value: Value | null
  readonly state: NodeState
  readonly mode: 'fill' | 'design' | 'readonly'
  readonly locale: string
  readonly defaultLocale?: string
  readonly fieldData?: FieldData
  readonly t: (key: string, params?: Readonly<Record<string, unknown>>) => string
  readonly onChange: (value: Value | null) => void
  readonly onBlur: () => void
  readonly ids: { readonly input: string; readonly label: string; readonly description: string; readonly error: string }
  readonly control?: { readonly required: boolean; readonly 'aria-describedby'?: string; readonly 'aria-invalid'?: true }
  readonly placeholder?: string
  readonly uploads: UploadApi
  /** Reads an image the form author placed in this field's options. */
  readonly loadMedia?: (fileId: string, signal: AbortSignal) => Promise<Blob>
  /** Present while a respondent fills a form whose field type declares `usesMap` and the installation has a map provider. */
  readonly map?: MapApi
  readonly searchDatasetOptions?: (query: string) => void
  readonly dataSource: (id: string, params: Readonly<Record<string, unknown>>) => Promise<readonly Option[]>
}

export interface DisplayRendererProps<Props> extends Pick<FieldRendererProps<Props, never>, 'mode' | 'locale' | 't'> {
  readonly node: DisplayNode
  readonly props: Props
  readonly defaultLocale: string
  readonly interpolate: (text: Text) => string
  readonly localAsset?: (fileId: string) => Blob | undefined
}

export interface RuntimeContext extends Pick<FormContributionRegistries, 'validators' | 'functions'> {
  readonly fields: FormContributionRegistries['fields'] & {
    registerRenderer<Props, Value>(name: string, component: ClientComponent<FieldRendererProps<Props, Value>>): void
    registerDisplayRenderer<Props>(name: string, component: ClientComponent<DisplayRendererProps<Props>>): void
  }
  readonly locales: LocaleRegistry
  readonly paymentProviders: NamedComponentRegistry
}

export function defineRuntime<Setup extends PluginSetup<RuntimeContext>>(setup: Setup): Setup {
  return setup
}
