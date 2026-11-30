import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(({ audit }) => audit.captureCoreEvents())
