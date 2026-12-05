import { defineServer } from '@wrongform/plugin-sdk'
import { callout, divider, heading, image, paragraph } from './fields.js'
import { printCallout, printDivider, printHeading, printImage, printParagraph } from './print-content.js'

export default defineServer(({ fields }) => {
  fields.register({ ...heading, displayPrint: printHeading })
  fields.register({ ...paragraph, displayPrint: printParagraph })
  fields.register({ ...callout, displayPrint: printCallout })
  fields.register({ ...divider, displayPrint: printDivider })
  fields.register({ ...image, displayPrint: printImage })
})
