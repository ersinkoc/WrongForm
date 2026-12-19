import { parseExpression, parseInterpolation } from '@wrongform/plugin-sdk'
import type { DesignedBlock, DesignedTemplate } from './model.js'

export function validateDesignedTemplatePublication(template: DesignedTemplate): boolean {
  const checked = new Set<string>()
  function validExpression(source: string): boolean {
    if (checked.has(source)) return true
    if (!parseExpression(source).success) return false
    checked.add(source)
    return true
  }

  function validBlock(block: DesignedBlock): boolean {
    switch (block.type) {
      case 'text':
        return Object.values(block.content).every(text =>
          parseInterpolation(text).every(part => part.kind === 'text' || validExpression(part.source)))
      case 'columns':
        return block.columns.every(column => column.every(validBlock))
      case 'conditional':
        return validExpression(block.when) && block.children.every(validBlock)
      case 'repeat':
        return block.children.every(validBlock)
      case 'table':
        return block.columns.every(column => validExpression(column.value)) &&
          (block.totals?.every(total => validExpression(total.value)) ?? true)
      case 'qr':
        return block.content === 'verify' || validExpression(block.content)
      default:
        return true
    }
  }

  return [template.body, template.header, template.footer, template.firstPageHeader ?? []]
    .every(blocks => blocks.every(validBlock))
}
