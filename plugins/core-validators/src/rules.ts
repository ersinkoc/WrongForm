import { v } from '@oxog/vld'
import { defineValidator, matchSafePattern } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'
import { dateRange, emailDomain, fileSize, fileType } from './domain-date-files.js'
import { uniqueInRepeat } from './repeat-uniqueness.js'

const lengthParams = v.strictObject({ length: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
const numberParams = v.strictObject({ limit: v.number() })
const patternParams = v.strictObject({
  pattern: v.string().min(1).refine(source => matchSafePattern('', source).diagnostic !== 'expr.regex_unsafe', 'Use a supported form pattern.'),
})

const issue = (name: string, en: string, tr: string) => ({ code: `core-validators.${name}`, message: { en, tr } })

export const minLength = defineValidator({
  name: 'min-length', appliesTo: ['string'], paramsSchema: lengthParams, messageKey: 'core-validators.min-length',
  expressions: { length: 'number' },
  validate(value, { length }) {
    if (typeof value !== 'string' || Array.from(value).length >= length) return null
    return issue('min-length', `Enter at least ${length} characters.`, `En az ${length} karakter gir.`)
  },
  ai: { description: 'Requires at least length Unicode code points.' },
})

export const maxLength = defineValidator({
  name: 'max-length', appliesTo: ['string'], paramsSchema: lengthParams, messageKey: 'core-validators.max-length',
  expressions: { length: 'number' },
  validate(value, { length }) {
    if (typeof value !== 'string' || Array.from(value).length <= length) return null
    return issue('max-length', `Enter at most ${length} characters.`, `En çok ${length} karakter gir.`)
  },
  ai: { description: 'Allows at most length Unicode code points.' },
})

export const minimum = defineValidator({
  name: 'min', appliesTo: ['number'], paramsSchema: numberParams, messageKey: 'core-validators.min',
  expressions: { limit: 'number' },
  validate(value, { limit }) {
    if (typeof value !== 'number' || value >= limit) return null
    return issue('min', `Enter ${limit} or more.`, `${limit} veya daha büyük bir değer gir.`)
  },
  ai: { description: 'Checks a numeric lower limit, inclusive.' },
})

export const maximum = defineValidator({
  name: 'max', appliesTo: ['number'], paramsSchema: numberParams, messageKey: 'core-validators.max',
  expressions: { limit: 'number' },
  validate(value, { limit }) {
    if (typeof value !== 'number' || value <= limit) return null
    return issue('max', `Enter ${limit} or less.`, `${limit} veya daha küçük bir değer gir.`)
  },
  ai: { description: 'Checks a numeric upper limit, inclusive.' },
})

export const pattern = defineValidator({
  name: 'pattern', appliesTo: ['string'], paramsSchema: patternParams, messageKey: 'core-validators.pattern',
  validate(value, params) {
    if (typeof value !== 'string' || matchSafePattern(value, params.pattern).matched) return null
    return issue('pattern', 'Use the requested format.', 'İstenen biçimi kullan.')
  },
  ai: { description: 'Matches a literal pattern with the bounded WrongForm matcher.' },
})

const expressionParams = v.strictObject({ passes: v.boolean().meta({ 'x-wrongform-ui': 'validation-predicate' }) })
export const expression = defineValidator<v.infer<typeof expressionParams>>({
  name: 'expr', appliesTo: 'any', paramsSchema: expressionParams, messageKey: 'core-validators.expr',
  expressions: { passes: 'boolean' },
  validate(_value, { passes }) {
    return passes ? null : issue('expr', 'Check this answer against the form rules.', 'Bu cevabı form kurallarına göre kontrol et.')
  },
  ai: { description: 'Requires the boolean WFX passes parameter to evaluate to true whenever this validator runs.' },
})

export function registerValidators({ validators }: Pick<FormContributionRegistries, 'validators'>) {
  validators.register(minLength)
  validators.register(maxLength)
  validators.register(minimum)
  validators.register(maximum)
  validators.register(pattern)
  validators.register(emailDomain)
  validators.register(dateRange)
  validators.register(fileType)
  validators.register(fileSize)
  validators.register(uniqueInRepeat)
  validators.register(expression)
}
