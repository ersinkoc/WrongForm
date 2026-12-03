import { defineServer, type FormProofFactory } from '@wrongform/plugin-sdk'
import { createFormProof } from './proof.js'
import { reviewSubmission } from './submit-guard.js'

export default defineServer(ctx => {
  const factory: FormProofFactory = key => createFormProof(key, (name, value, ttl) => ctx.kv.setIfAbsent(name, value, ttl))
  ctx.services.provide('antiabuse.proof', factory)
  ctx.services.provide('antiabuse.submit', reviewSubmission)
})
