import { runConformance } from '@wrongform/testing'
import plugin from '../wrongform.plugin.js'
import builder from './builder.js'

runConformance(plugin, { entries: { builder } })
