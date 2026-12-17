import { runConformance } from '@wrongform/testing'
import plugin from '../wrongform.plugin.js'
import server from './server.js'

runConformance(plugin, { entries: { server } })
