import { v } from '@oxog/vld'
import { defineFieldType, fileRefSchema } from '@wrongform/plugin-sdk/client'
import type { FileRef } from '@wrongform/plugin-sdk/client'

export const bytesPerMib = 1024 ** 2
const extensions = /^\.[a-z0-9][a-z0-9.+_-]*$/u
const mime = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u
const mediaGroups = new Set(['audio/*', 'image/*', 'video/*'])
const acceptEntry = v.string().trim().toLowerCase()
  .refine(value => extensions.test(value) || mime.test(value) || mediaGroups.has(value), 'Use a file extension or MIME type.')

const propsSchema = v.strictObject({
  accept: v.array(acceptEntry).meta({ 'x-wrongform-ui': 'string-list' }).default([]),
  maxFiles: v.number().int().positive().default(1),
  maxSizeMb: v.number().positive().default(10),
})

export type FileProps = v.infer<typeof propsSchema>

export function fileLimit(file: Pick<FileRef, 'name' | 'size' | 'mime'>, props: FileProps): 'size' | 'type' | undefined {
  if (file.size > props.maxSizeMb * bytesPerMib) return 'size'
  if (!props.accept.length) return
  const name = file.name.toLowerCase()
  const type = file.mime.toLowerCase()
  const accepted = props.accept.some(token => {
    if (token.startsWith('.')) return name.endsWith(token)
    if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1))
    return type === token
  })
  if (!accepted) return 'type'
}

export const fileField = defineFieldType<FileProps, FileRef[]>({
  name: 'file', version: 1, kind: 'field', category: 'media', icon: 'file',
  label: { en: 'File attachment', tr: 'Dosya eki' }, propsSchema, defaultProps: { accept: [], maxFiles: 1, maxSizeMb: 10 },
  exprType: { kind: 'list', item: 'file' },
  valueSchema: props => v.array(fileRefSchema).max(props.maxFiles)
    .refine(files => files.every(file => !fileLimit(file, props)), 'Use files within the configured limits.'),
  isEmpty: value => value === null || value === undefined || Array.isArray(value) && value.length === 0,
  ai: { digitize: { type: 'file' }, description: 'A list of attached documents or other files. Configures accepted formats, count and size per file.' },
})
