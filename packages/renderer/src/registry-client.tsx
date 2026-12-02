import type { DisplayRendererProps, FieldData, FieldRendererProps, RuntimeContext } from '@wrongform/plugin-sdk/client'
import type { DisplayNode, FieldNode, Text } from '@wrongform/schema'
import { createElement } from 'react'
import type { ComponentType, ReactNode } from 'react'

type FieldProps = FieldRendererProps<unknown, unknown>
type DisplayProps = DisplayRendererProps<unknown>
type FieldDefinition = Parameters<RuntimeContext['fields']['register']>[0]

interface ResolvedField {
  readonly label: Text
  render(props: Omit<FieldProps, 'props' | 'fieldData'>): ReactNode
}

interface ResolvedDisplay {
  render(props: Omit<DisplayProps, 'props'>): ReactNode
}

export interface ClientFieldRegistry {
  fields(pluginId: string): RuntimeContext['fields']
  resolve(node: FieldNode): ResolvedField | undefined
  resolveDisplay(node: DisplayNode): ResolvedDisplay | undefined
  designOnly(node: FieldNode): boolean
}

export function createClientFieldRegistry(fieldData?: FieldData): ClientFieldRegistry {
  const definitions = new Map<string, FieldDefinition>()
  const components = new Map<string, ComponentType<FieldProps>>()
  const displayComponents = new Map<string, ComponentType<DisplayProps>>()
  return {
    fields(pluginId) {
      return {
        register(definition) {
          definitions.set(`${pluginId}/${definition.name}`, definition as FieldDefinition)
        },
        registerRenderer(name, component) {
          // The SDK exposes framework-independent components. This host renders React components.
          components.set(`${pluginId}/${name}`, component as unknown as ComponentType<FieldProps>)
        },
        registerDisplayRenderer(name, component) {
          displayComponents.set(`${pluginId}/${name}`, component as unknown as ComponentType<DisplayProps>)
        },
      }
    },
    resolve(node) {
      const definition = definitions.get(node.type)
      const renderer = components.get(node.type)
      if (definition?.kind !== 'field' || !renderer || definition.version !== node.typeVersion) return
      const parsed = definition.propsSchema.safeParse(node.props)
      if (!parsed.success) return
      return {
        label: definition.label,
        render: input => createElement(renderer, { ...input, props: parsed.data, ...(fieldData && { fieldData }) }),
      }
    },
    resolveDisplay(node) {
      const definition = definitions.get(node.type)
      const renderer = displayComponents.get(node.type)
      if (definition?.kind !== 'display' || !renderer || definition.version !== node.typeVersion) return
      const parsed = definition.propsSchema.safeParse(node.props)
      if (!parsed.success) return
      return { render: input => createElement(renderer, { ...input, props: parsed.data }) }
    },
    designOnly(node) {
      const definition = definitions.get(node.type)
      if (definition?.kind !== 'field' || definition.version !== node.typeVersion || !definition.designOnly) return false
      const parsed = definition.propsSchema.safeParse(node.props)
      return parsed.success && definition.designOnly(parsed.data)
    },
  }
}
