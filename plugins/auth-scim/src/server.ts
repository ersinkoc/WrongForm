import { defineServer } from '@wrongform/plugin-sdk'
import { scimDiscovery } from './discovery.js'

export default defineServer(ctx => {
  ctx.authProviders.register({ name: 'scim', kind: 'provisioning', scim: scimDiscovery })
})
