import type { Confirmation, FormSchema, Issue, Text } from '../types.js'

export function forEachFormText(schema: FormSchema, visit: (value: Text, path: Issue['path']) => void): void {
  function text(value: Text | undefined, path: Issue['path']): void {
    if (value) visit(value, path)
  }

  function confirmation(value: Confirmation, path: Issue['path']): void {
    if (value.kind === 'message') {
      text(value.title, [...path, 'title'])
      text(value.body, [...path, 'body'])
    }
  }

  for (const [index, page] of schema.pages.entries()) {
    text(page.title, ['pages', index, 'title'])
    text(page.description, ['pages', index, 'description'])
  }
  for (const [id, node] of Object.entries(schema.nodes)) {
    text(node.label, ['nodes', id, 'label'])
    text(node.description, ['nodes', id, 'description'])
    text(node.help, ['nodes', id, 'help'])
    text(node.print?.label, ['nodes', id, 'print', 'label'])
    if (node.kind === 'field') {
      text(node.placeholder, ['nodes', id, 'placeholder'])
      node.validations?.forEach((validation, index) => text(validation.message, ['nodes', id, 'validations', index, 'message']))
    }
  }
  schema.settings.statuses.forEach((status, index) => text(status.label, ['settings', 'statuses', index, 'label']))
  text(schema.settings.limits.closedMessage, ['settings', 'limits', 'closedMessage'])
  text(schema.print.header, ['print', 'header'])
  text(schema.print.footer, ['print', 'footer'])
  text(schema.submit.buttonLabel, ['submit', 'buttonLabel'])
  confirmation(schema.submit.confirmation, ['submit', 'confirmation'])
  schema.submit.rules?.forEach((rule, index) => confirmation(rule.confirmation, ['submit', 'rules', index, 'confirmation']))
}
