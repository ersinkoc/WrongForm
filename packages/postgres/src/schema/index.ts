import * as accessLinks from './access-links.js'
import * as ai from './ai.js'
import * as aiThreads from './ai-threads.js'
import * as builder from './builder.js'
import * as domains from './domains.js'
import * as datasets from './datasets.js'
import * as documentStorage from './documents.js'
import * as responseExports from './exports.js'
import * as identity from './identity.js'
import * as plugins from './plugins.js'
import * as operations from './operations.js'
import * as privacy from './privacy.js'
import * as respondent from './respondent.js'
import * as storage from './uploads.js'
import * as submissions from './submissions.js'
import * as webhooks from './webhooks.js'

export * from './access-links.js'
export * from './ai.js'
export * from './ai-threads.js'
export * from './builder.js'
export * from './domains.js'
export * from './datasets.js'
export * from './documents.js'
export * from './exports.js'
export * from './identity.js'
export * from './plugins.js'
export * from './operations.js'
export * from './privacy.js'
export * from './respondent.js'
export * from './uploads.js'
export * from './submissions.js'
export * from './webhooks.js'

export const phaseOneTables = { ...identity, ...plugins, ...operations }
export const phaseTwoTables = { ...builder, ...ai }
export const phaseThreeTables = { ...accessLinks, ...respondent, ...storage, ...submissions, ...webhooks, ...domains, ...datasets, ...responseExports, ...privacy }
export const phaseFourTables = { ...documentStorage }
export const phaseFiveTables = { ...aiThreads }
