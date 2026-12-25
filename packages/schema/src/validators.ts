import { v } from '@oxog/vld'
import { timeLimitSecondsSchema, timingSettingsSchema } from './time-limits.js'

export const tenantScriptIdSchema = v.string().regex(/^tsc_[0-9A-HJKMNP-TV-Z]{26}$/u)

export const DATA_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/
export const dataKeySchema = v.string().regex(DATA_KEY_PATTERN)
export const nodeIdSchema = qualifiedString<`nd_${string}`>(/^nd_[0-9A-HJKMNP-TV-Z]{1,26}$/)
export const pageIdSchema = qualifiedString<`pg_${string}`>(/^pg_[0-9A-HJKMNP-TV-Z]{1,26}$/)
export const pluginIdSchema = v.string().regex(/^[a-z][a-z0-9-]{1,39}$/)
export const nodeTypeSchema = qualifiedString<`${string}/${string}`>(/^[a-z][a-z0-9-]{1,39}\/[^/\s]+$/)

function qualifiedString<T extends string>(pattern: RegExp): v.Schema<T, unknown, unknown> {
  // The patterns passed above guarantee the respective template-literal output.
  return v.string().regex(pattern) as unknown as v.Schema<T, unknown, unknown>
}

// BCP 47 also permits private-use tags and earlier forms outside the current Intl grammar.
const GRANDFATHERED_LOCALES: ReadonlySet<string> = new Set([
  'en-gb-oed', 'i-ami', 'i-bnn', 'i-default', 'i-enochian', 'i-hak', 'i-klingon', 'i-lux',
  'i-mingo', 'i-navajo', 'i-pwn', 'i-tao', 'i-tay', 'i-tsu', 'sgn-be-fr', 'sgn-be-nl',
  'sgn-ch-de', 'art-lojban', 'cel-gaulish', 'no-bok', 'no-nyn', 'zh-guoyu', 'zh-hakka',
  'zh-min', 'zh-min-nan', 'zh-xiang',
])
export const localeSchema = v.string().refine(locale => {
  if (GRANDFATHERED_LOCALES.has(locale.toLowerCase()) || /^x(?:-[a-z0-9]{1,8})+$/i.test(locale)) return true
  try {
    return Intl.getCanonicalLocales(locale).length === 1
  } catch {
    return false
  }
}, 'Expected a BCP 47 language tag.')
export const exprSchema = v.string()
export const textSchema = v.record(localeSchema, v.string())

const jsonPropsSchema = v.record(v.unknown())
const positiveInt = v.number().int().positive()
const nonnegativeInt = v.number().int().nonnegative()
const booleanOrExpr = v.union([v.boolean(), exprSchema])
const verification = v.strictObject({ nodeKey: dataKeySchema, requiredBeforeSubmit: v.boolean() })

export const variableSchema = v.strictObject({ name: v.string(), value: exprSchema })
export const submissionStatusDefSchema = v.strictObject({
  key: dataKeySchema,
  label: textSchema,
  color: v.enum(['gray', 'blue', 'green', 'amber', 'red', 'violet']),
  final: v.boolean(),
})

export const formAiSettingsSchema = v.strictObject({
  extract: v.array(v.strictObject({
    name: v.string(),
    sourceFileKey: dataKeySchema,
    targets: v.array(v.strictObject({ key: dataKeySchema, instruction: v.string().optional() })),
    autoRun: v.boolean(),
    autoApply: v.boolean(),
  })).optional(),
  summarize: v.strictObject({ sources: v.array(dataKeySchema), documentSources: v.array(dataKeySchema).exactOptional(), autoRun: v.boolean(), maxWords: positiveInt }).optional(),
  classify: v.strictObject({
    labels: v.array(v.strictObject({ key: v.string(), description: v.string() })),
    sources: v.array(dataKeySchema),
    autoRun: v.boolean(),
    applyAsTag: v.boolean(),
  }).optional(),
})

export const formSettingsSchema = v.strictObject({
  defaultLocale: localeSchema,
  locales: v.array(localeSchema).min(1),
  mode: v.enum(['single', 'wizard']),
  wizard: v.strictObject({
    progress: v.enum(['bar', 'steps', 'none']),
    allowBack: v.boolean(),
    validateOnNext: v.boolean(),
    summaryPage: v.boolean(),
  }).optional(),
  saveAndResume: v.strictObject({ enabled: v.boolean(), emailLink: v.boolean(), ttlDays: positiveInt }),
  verification: v.strictObject({ email: verification.optional(), phone: verification.optional() }).optional(),
  limits: v.strictObject({
    onePer: v.enum(['none', 'session', 'verifiedEmail', 'verifiedPhone']),
    maxSubmissions: nonnegativeInt.optional(),
    opensAt: v.iso.datetime({ offset: true }).optional(),
    closesAt: v.iso.datetime({ offset: true }).optional(),
    closedMessage: textSchema.optional(),
  }),
  antiAbuse: v.strictObject({ pow: v.enum(['off', 'low', 'high']), honeypot: v.boolean(), minFillSeconds: nonnegativeInt }),
  shufflePages: v.boolean().exactOptional(),
  timing: timingSettingsSchema.exactOptional(),
  statuses: v.array(submissionStatusDefSchema),
  retention: v.strictObject({ afterDays: positiveInt.max(Number.MAX_SAFE_INTEGER), action: v.enum(['anonymize', 'delete']) }).optional(),
  themeId: v.string().optional(),
  analytics: v.strictObject({ enabled: v.boolean() }),
  embed: v.strictObject({ allowedOrigins: v.array(v.string()) }).optional(),
  ai: formAiSettingsSchema.optional(),
  notifications: v.strictObject({
    respondentReceipt: v.strictObject({
      enabled: v.boolean(),
      emailKey: dataKeySchema.optional(),
      includeAnswers: v.boolean(),
      includePdf: v.boolean(),
    }).optional(),
    team: v.strictObject({
      recipients: v.array(v.union([
        v.strictObject({ userId: v.string() }),
        v.strictObject({ roleKey: v.string() }),
        v.strictObject({ email: v.email() }),
      ])),
      includeAnswers: v.boolean(),
    }).optional(),
  }).optional(),
})

export const confirmationSchema = v.discriminatedUnion('kind', [
  v.strictObject({
    kind: v.literal('message'),
    title: textSchema,
    body: textSchema,
    showPdfDownload: v.boolean(),
    showEditLink: v.boolean(),
  }),
  v.strictObject({ kind: v.literal('redirect'), url: exprSchema }),
])

export const submitSettingsSchema = v.strictObject({
  buttonLabel: textSchema.optional(),
  confirmation: confirmationSchema,
  rules: v.array(v.strictObject({ when: exprSchema, confirmation: confirmationSchema })).optional(),
  editWindowHours: v.number().nonnegative().optional(),
})

export const navRuleSchema = v.strictObject({
  when: exprSchema,
  goto: v.union([pageIdSchema, v.literal('$submit')]),
})
export const pageSchema = v.strictObject({
  id: pageIdSchema,
  title: textSchema.optional(),
  description: textSchema.optional(),
  children: v.array(nodeIdSchema),
  visible: exprSchema.optional(),
  next: v.array(navRuleSchema).optional(),
  shuffle: v.boolean().exactOptional(),
  timeLimitSeconds: timeLimitSecondsSchema.exactOptional(),
  pinned: v.boolean().exactOptional(),
})

export const layoutSchema = v.strictObject({
  span: v.literal([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  start: positiveInt.max(12).optional(),
  newRow: v.boolean().optional(),
})
export const nodeLogicSchema = v.strictObject({
  visible: exprSchema.optional(),
  enabled: exprSchema.optional(),
  required: booleanOrExpr.optional(),
  readonly: booleanOrExpr.optional(),
  value: exprSchema.optional(),
  default: exprSchema.optional(),
})
export const nodePrintSchema = v.strictObject({
  hidden: booleanOrExpr.optional(),
  label: textSchema.optional(),
  pageBreakBefore: v.boolean().optional(),
  keepTogether: v.boolean().optional(),
})
export const validationRefSchema = v.strictObject({
  id: nodeTypeSchema,
  params: jsonPropsSchema.optional(),
  message: textSchema.optional(),
  when: exprSchema.optional(),
})
export const blockRefSchema = v.strictObject({
  blockId: v.string(),
  version: positiveInt,
  detached: v.boolean(),
  link: v.strictObject({ instanceId: v.string().regex(/^bki_[0-9A-HJKMNP-TV-Z]{26}$/u), sourceNodeId: nodeIdSchema }).exactOptional(),
})
const nodeBaseShape = {
  id: nodeIdSchema,
  type: nodeTypeSchema,
  typeVersion: positiveInt,
  label: textSchema.optional(),
  description: textSchema.optional(),
  help: textSchema.optional(),
  props: jsonPropsSchema,
  layout: layoutSchema,
  logic: nodeLogicSchema.optional(),
  print: nodePrintSchema.optional(),
  blockRef: blockRefSchema.optional(),
  pinned: v.boolean().exactOptional(),
}
export const nodeBaseSchema = v.strictObject(nodeBaseShape)
export const fieldNodeSchema = v.strictObject({
  ...nodeBaseShape,
  kind: v.literal('field'),
  key: v.string(),
  placeholder: textSchema.optional(),
  validations: v.array(validationRefSchema).optional(),
  sensitive: v.boolean().optional(),
  analytics: v.strictObject({ exclude: v.boolean() }).optional(),
})
export const sectionNodeSchema = v.strictObject({
  ...nodeBaseShape, kind: v.literal('section'), children: v.array(nodeIdSchema),
})
export const sectionPropsSchema = v.strictObject({
  collapsible: v.boolean().default(false),
  border: v.boolean().default(true),
  shuffle: v.boolean().meta({ title: 'builder.property.shuffleSection' }).exactOptional(),
})
export const repeatNodeSchema = v.strictObject({
  ...nodeBaseShape, kind: v.literal('repeat'), key: v.string(), children: v.array(nodeIdSchema),
})
export const displayNodeSchema = v.strictObject({ ...nodeBaseShape, kind: v.literal('display') })
export const nodeSchema = v.discriminatedUnion('kind', [fieldNodeSchema, sectionNodeSchema, repeatNodeSchema, displayNodeSchema])

export const repeatPropsSchema = v.strictObject({
  min: nonnegativeInt.max(500).default(0),
  max: nonnegativeInt.max(500).default(50),
  count: exprSchema.meta({ 'x-wrongform-ui': 'expression' }).optional(),
  itemLabel: textSchema.meta({ 'x-wrongform-ui': 'localized-text' }).optional(),
  addLabel: textSchema.meta({ 'x-wrongform-ui': 'localized-text' }).optional(),
  display: v.enum(['cards', 'table']).default('cards'),
}).refine(props => props.min <= props.max, 'Repeat minimum exceeds its maximum.')

export const optionSchema = v.strictObject({
  value: v.string(),
  label: textSchema,
  description: textSchema.optional(),
  image: v.string().optional(),
  alt: textSchema.optional(),
  pinned: v.boolean().exactOptional(),
})
export const choiceSourceSchema = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('static') }),
  v.strictObject({
    kind: v.literal('dataset'), datasetKey: v.string(), valueColumn: v.string(), labelColumn: v.string(),
    filter: exprSchema.optional(),
  }),
  v.strictObject({ kind: v.literal('dataSource'), id: nodeTypeSchema, params: v.record(exprSchema) }),
])

export const choicePropsSchema = v.strictObject({
  options: v.array(optionSchema).optional(),
  optionsSource: choiceSourceSchema.optional(),
  optionsFilter: exprSchema.optional(),
  allowOther: v.boolean().optional(),
  shuffle: v.boolean().optional(),
})

export const moneySchema = v.strictObject({ amountMinor: v.number().int(), currency: v.string() })
export const fileRefSchema = v.strictObject({
  fileId: v.string(), name: v.string(), size: nonnegativeInt, mime: v.string(),
})
export const addressSchema = v.strictObject({
  line1: v.string(),
  line2: v.string().optional(),
  city: v.string(),
  region: v.string().optional(),
  postalCode: v.string().optional(),
  country: v.string(),
  extra: v.record(v.string()).optional(),
})
type RecursiveValue =
  | string | number | boolean | null | string[]
  | v.infer<typeof moneySchema> | v.infer<typeof addressSchema>
  | v.infer<typeof fileRefSchema> | v.infer<typeof fileRefSchema>[]
  | Record<string, RecursiveValue>[] | Record<string, unknown>
export const formValuesSchema = v.record(dataKeySchema, v.lazy((): v.Schema<RecursiveValue, unknown, unknown> => valueSchema))
export const valueSchema: v.Schema<RecursiveValue, unknown, unknown> = v.union([
  v.string(), v.number(), v.boolean(), v.null(), v.array(v.string()),
  moneySchema, addressSchema, fileRefSchema, v.array(fileRefSchema), v.array(formValuesSchema), jsonPropsSchema,
])

export const printSettingsSchema = v.strictObject({
  paper: v.enum(['A4', 'A5', 'Letter', 'Legal']),
  orientation: v.enum(['portrait', 'landscape']),
  marginsMm: v.strictObject({
    top: v.number().nonnegative(), right: v.number().nonnegative(), bottom: v.number().nonnegative(), left: v.number().nonnegative(),
  }),
  header: textSchema.optional(),
  footer: textSchema.optional(),
  showEmpty: v.boolean(),
  showAllOptions: v.boolean().exactOptional(),
  showQr: v.boolean(),
  pdfa: v.boolean().exactOptional(),
  defaultTemplateId: v.string().optional(),
})
const nodeDictionary = v.record(nodeIdSchema, nodeSchema)
export const blockFragmentSchema = v.strictObject({
  rootIds: v.array(nodeIdSchema),
  nodes: nodeDictionary,
  variables: v.array(variableSchema).optional(),
})
export const formSchema = v.strictObject({
  schemaVersion: v.literal(1),
  settings: formSettingsSchema,
  pages: v.array(pageSchema).min(1),
  nodes: nodeDictionary,
  variables: v.array(variableSchema),
  print: printSettingsSchema,
  submit: submitSettingsSchema,
  plugins: v.record(pluginIdSchema, v.string().min(1)),
})
