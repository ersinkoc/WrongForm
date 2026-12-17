import { defineBlock } from '@wrongform/plugin-sdk/client'

const layout = { span: 12 } as const
const review = 'Adapt the placeholders for the organization and have legal counsel review before publishing.'

export const gdprNotice = defineBlock({
  name: 'gdpr-notice', category: 'privacy',
  label: { en: 'GDPR privacy notice', et: 'Isikuandmete töötlemise teavitus' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/heading', typeVersion: 1, layout,
        props: { level: 2, text: { en: 'How we process your personal data', et: 'Kuidas me sinu isikuandmeid töötleme' } } },
      nd_02: { id: 'nd_02', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '**[Controller and contact details]** processes [Data categories] for [Purposes] on the basis of [Legal basis]. We retain the data for [Retention period or criteria] and disclose it to [Recipients]. [International transfers and safeguards, if applicable.]\n\n[Required information and consequences of withholding it.] [Automated decision-making, if applicable.] To exercise [Applicable rights], use [Rights and withdrawal contact]. You can lodge a complaint with [Supervisory authority].',
          et: '**[Vastutav töötleja ja kontaktandmed]** töötleb [Andmeliigid] eesmärkidel [Eesmärgid] õiguslikul alusel [Õiguslik alus]. Säilitame andmeid [Säilitusaeg või selle määramise kriteeriumid] ja edastame neid [Vastuvõtjad]. [Rahvusvaheline edastamine ja kaitsemeetmed, kui kohaldub.]\n\n[Andmete esitamise kohustus ja esitamata jätmise tagajärjed.] [Automatiseeritud otsused, kui kohaldub.] [Kohalduvate õiguste] kasutamiseks pöördu [Õiguste kasutamise ja nõusoleku tagasivõtmise kontakt] poole. Võid esitada kaebuse järelevalveasutusele [Asutuse nimi ja kontaktandmed].',
        } } },
    },
  },
})

export const gdprConsent = defineBlock({
  name: 'gdpr-consent', category: 'privacy',
  label: { en: 'GDPR consent choice', et: 'Nõusolek isikuandmete töötlemiseks' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '[Controller] asks for consent to process [Data categories] for [Specific purpose]. This choice is optional. You can withdraw consent through [Withdrawal contact].',
          et: '[Vastutav töötleja] küsib nõusolekut [Andmeliigid] töötlemiseks eesmärgil [Konkreetne eesmärk]. Valik on vabatahtlik. Nõusoleku saad tagasi võtta [Tagasivõtmise kontakt] kaudu.',
        } } },
      nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/checkbox', typeVersion: 1, key: 'gdpr_consent', layout,
        label: { en: 'Consent choice', et: 'Nõusolek' },
        props: { text: {
          en: 'I consent to the processing of [Data categories] for [Specific purpose].',
          et: 'Annan nõusoleku [Andmeliigid] töötlemiseks eesmärgil [Konkreetne eesmärk].',
        } } },
    },
  },
})
