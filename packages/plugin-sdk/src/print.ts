import type { FormContributionRegistries } from './define.js'
import type { PdfElementMetadata, PrintModel } from './providers.js'
import type { ClientComponent, PluginSetup } from './types.js'

export interface PrintContext {
  readonly fields: FormContributionRegistries['fields'] & { registerPrinter<Props>(name: string, component: ClientComponent<Props>): void }
  readonly pdfElements: {
    register<Props>(definition: PdfElementMetadata<Props>): void
    registerRenderer<Props>(name: string, component: ClientComponent<{ readonly props: Props; readonly model: PrintModel }>): void
  }
}

export function definePrint<Setup extends PluginSetup<PrintContext>>(setup: Setup): Setup {
  return setup
}
