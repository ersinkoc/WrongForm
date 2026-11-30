import type { ClientComponent, ContributionRegistry, PluginSetup } from './types.js'

export interface PrintContext {
  readonly fields: ContributionRegistry & { registerPrinter<Props>(name: string, component: ClientComponent<Props>): void }
  readonly pdfElements: ContributionRegistry
}

export function definePrint<Setup extends PluginSetup<PrintContext>>(setup: Setup): Setup {
  return setup
}
