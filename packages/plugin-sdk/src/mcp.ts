export interface McpFormListInput {
  readonly limit?: number
  readonly cursor?: string
}

export interface McpFormListItem {
  readonly id: string
  readonly title: string
  readonly slug: string
  readonly status: 'draft' | 'published' | 'closed' | 'archived'
  readonly workspaceId: string
  readonly currentVersion: number | null
}

export interface McpFormList {
  readonly items: readonly McpFormListItem[]
  readonly nextCursor: string | null
}

export type McpFormListResult = McpFormList | { readonly error: 'invalidCursor' | 'accessDenied' }

/** Request-local access to the operations authorized by the installation. */
export interface McpRequestServices {
  readonly readPayload: () => Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }>
  readonly listForms?: (input: McpFormListInput) => Promise<McpFormListResult>
}

export type McpTransport = (headers: Headers, services: McpRequestServices) => Promise<Response>
