import type { BuilderContext } from '@wrongform/plugin-sdk/client'

export function builderModuleContext(overrides: Partial<BuilderContext>): BuilderContext {
  const ignore = () => {}
  return {
    pdfElements: { register: ignore, registerInspector: ignore }, pdfLayouts: { registerEditor: ignore },
    pdfOverlays: { registerCanvas: ignore, registerPlacementInspector: ignore, registerAcroFormEditor: ignore, registerTemplateSerializer: ignore },
    fields: { register: ignore, registerInspector: ignore }, builderLints: { register: ignore }, builderPanels: { register: ignore },
    palette: { add: ignore }, authProviders: { register: ignore }, workflowSteps: { register: ignore }, adminPages: { register: ignore },
    inboxActions: { register: ignore }, dashboardWidgets: { register: ignore },
    locales: { registerMessages: ignore, registerAddressFormat: ignore, registerPhoneMeta: ignore },
    ...overrides,
  }
}
