import { defineBlock } from '@wrongform/plugin-sdk/client'

const layout = { span: 12 } as const
const review = 'Adapt the placeholders for the organization and have legal counsel review before publishing.'

export const gdprNotice = defineBlock({
  name: 'dsgvo-notice', category: 'privacy',
  label: { en: 'GDPR privacy notice', de: 'Datenschutzhinweise zur DSGVO' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/heading', typeVersion: 1, layout,
        props: { level: 2, text: { en: 'How we process your personal data', de: 'Wie wir Ihre personenbezogenen Daten verarbeiten' } } },
      nd_02: { id: 'nd_02', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '**[Controller and contact details]** processes [Data categories] for [Purposes] on the basis of [Legal basis]. We retain the data for [Retention period or criteria] and disclose it to [Recipients]. [International transfers and safeguards, if applicable.]\n\n[Required information and consequences of withholding it.] [Automated decision-making, if applicable.] To exercise [Applicable rights], use [Rights and withdrawal contact]. You can lodge a complaint with [Supervisory authority].',
          de: '**[Verantwortlicher und Kontaktdaten]** verarbeitet [Datenkategorien] für [Zwecke] auf Grundlage von [Rechtsgrundlage]. Wir speichern die Daten für [Speicherdauer oder Kriterien] und geben sie an [Empfänger] weiter. [Drittlandübermittlungen und Garantien, soweit zutreffend.]\n\n[Pflicht zur Bereitstellung und Folgen der Nichtbereitstellung.] [Automatisierte Entscheidungen, soweit zutreffend.] Zur Ausübung Ihrer [Betroffenenrechte] wenden Sie sich an [Kontaktstelle für Betroffenenrechte und Widerruf]. Sie können bei [Aufsichtsbehörde] Beschwerde einlegen.',
        } } },
    },
  },
})

export const gdprConsent = defineBlock({
  name: 'dsgvo-consent', category: 'privacy',
  label: { en: 'GDPR consent choice', de: 'Einwilligung zur Datenverarbeitung' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '[Controller] asks for consent to process [Data categories] for [Specific purpose]. This choice is optional. You can withdraw consent through [Withdrawal contact].',
          de: '[Verantwortlicher] bittet um Ihre Einwilligung, [Datenkategorien] für [Konkreter Zweck] zu verarbeiten. Die Einwilligung ist freiwillig. Sie können sie jederzeit über [Widerrufskontakt] widerrufen.',
        } } },
      nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/checkbox', typeVersion: 1, key: 'dsgvo_consent', layout,
        label: { en: 'Consent choice', de: 'Einwilligung' },
        props: { text: {
          en: 'I consent to the processing of [Data categories] for [Specific purpose].',
          de: 'Ich willige ein, dass [Datenkategorien] für [Konkreter Zweck] verarbeitet werden.',
        } } },
    },
  },
})
