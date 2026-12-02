import { expect, test } from 'vitest'
import { dateRange, emailDomain, fileSize, fileType } from './domain-date-files.js'

const context = { locale: 'tr', now: '2026-12-02T10:00:00Z', path: ['sample'], expressionProps: {} }
const pdf = { fileId: 'pdf', name: 'report.pdf', mime: 'application/pdf', size: 1024 ** 2 }
const png = { fileId: 'png', name: 'photo.png', mime: 'image/png', size: 1024 }

test('matches SMTP domains case-insensitively and respects the subdomain label boundary', () => {
  const exact = emailDomain.paramsSchema.parse({ domains: [' EXAMPLE.TEST '] })
  expect(exact).toEqual({ domains: ['example.test'], allowSubdomains: false })
  expect(emailDomain.validate(' Person@EXAMPLE.TEST ', exact, context)).toBeNull()
  expect(emailDomain.validate('person@team.example.test', exact, context)).toMatchObject({ code: 'core-validators.email-domain' })
  const parent = { ...exact, allowSubdomains: true }
  expect(emailDomain.validate('person@team.example.test', parent, context)).toBeNull()
  expect(emailDomain.validate('person@badexample.test', parent, context)).toMatchObject({ code: 'core-validators.email-domain' })
  expect(emailDomain.paramsSchema.safeParse({ domains: ['bad..example.test'] }).success).toBe(false)
})

test('uses inclusive Gregorian calendar days and rejects impossible or reversed limits', () => {
  const range = dateRange.paramsSchema.parse({ earliest: '2024-02-29', latest: '2024-03-01' })
  expect(dateRange.paramsSchema.safeParse({ earliest: '2025-02-29', latest: '2025-03-01' }).success).toBe(false)
  expect(dateRange.paramsSchema.safeParse({ earliest: '2024-03-02', latest: '2024-03-01' }).success).toBe(false)
  expect(dateRange.validate('2024-02-29', range, context)).toBeNull()
  expect(dateRange.validate('2024-03-01', range, context)).toBeNull()
  expect(dateRange.validate('2024-02-28', range, context)).toMatchObject({ code: 'core-validators.date-range' })
})

test('checks exact MIME names and inclusive sizes for individual files and arrays', () => {
  const accepted = fileType.paramsSchema.parse({ mimeTypes: [' Application/PDF '] })
  expect(fileType.paramsSchema.safeParse({ mimeTypes: ['image/*'] }).success).toBe(false)
  expect(fileType.validate(pdf, accepted, context)).toBeNull()
  expect(fileType.validate([pdf, png], accepted, context)).toMatchObject({ code: 'core-validators.file-type' })
  expect(fileSize.validate([pdf, png], { maxSizeMb: 1 }, context)).toBeNull()
  expect(fileSize.validate({ ...pdf, size: pdf.size + 1 }, { maxSizeMb: 1 }, context)).toMatchObject({ code: 'core-validators.file-size' })
  expect(fileSize.paramsSchema.safeParse({ maxSizeMb: 0 }).success).toBe(false)
})
