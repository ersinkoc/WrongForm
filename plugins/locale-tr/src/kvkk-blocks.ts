import { defineBlock } from '@wrongform/plugin-sdk/client'

const layout = { span: 12 } as const
const review = 'Kuruluşuna göre uyarlayıp yayımlamadan önce bir avukata incelet. Adapt to your organization and have legal counsel review before publishing.'

export const kvkkNoticeBlock = defineBlock({
  name: 'kvkk-notice', category: 'privacy',
  label: { en: 'KVKK privacy notice template', tr: 'KVKK aydınlatma şablonu' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/heading', typeVersion: 1, layout,
        props: { level: 2, text: { en: 'Personal data notice', tr: 'Kişisel veriler hakkında aydınlatma' } } },
      nd_02: { id: 'nd_02', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '**[Data controller]** collects [Data categories] through [Collection method] for [Processing purposes]. The processing is based on [Applicable legal basis].\n\nWe may share the specified data with [Recipients] for [Transfer purposes].\n\nTo exercise your rights under Article 11 of the Turkish Personal Data Protection Law, contact [Request channel].',
          tr: '**[Veri sorumlusu]**, [Veri kategorileri] kapsamındaki verileri [Toplama yöntemi] ile [İşleme amaçları] için toplar. İşlemenin dayanağı [Uygulanabilir hukuki sebep].\n\nBelirtilen veriler [Alıcılar] ile [Aktarım amaçları] için paylaşılabilir.\n\n6698 sayılı Kanun’un 11. maddesindeki haklarını kullanmak için [Başvuru kanalı] üzerinden bize ulaşabilirsin.',
        } } },
    },
  },
})

export const kvkkConsentBlock = defineBlock({
  name: 'kvkk-consent', category: 'privacy',
  label: { en: 'KVKK explicit consent template', tr: 'KVKK açık rıza şablonu' },
  ai: { description: review },
  fragment: {
    rootIds: ['nd_01', 'nd_02', 'nd_03'],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'display', type: 'core-display/heading', typeVersion: 1, layout,
        props: { level: 2, text: { en: 'Explicit consent', tr: 'Açık rıza' } } },
      nd_02: { id: 'nd_02', kind: 'display', type: 'core-display/paragraph', typeVersion: 1, layout,
        props: { text: {
          en: '[Data controller] asks for your consent to process [Data categories] for [Specific purpose]. This choice is optional. You can withdraw your consent through [Request channel].',
          tr: '[Veri sorumlusu], [Veri kategorileri] kapsamındaki verileri [Belirli amaç] için işlemek üzere rızanı istiyor. Bu seçim isteğe bağlıdır. Rızanı [Başvuru kanalı] üzerinden geri çekebilirsin.',
        } } },
      nd_03: { id: 'nd_03', kind: 'field', type: 'core-fields/checkbox', typeVersion: 1, key: 'kvkk_explicit_consent', layout,
        label: { en: 'Explicit consent choice', tr: 'Açık rıza seçimi' },
        props: { text: {
          en: 'I consent to the processing of [Data categories] for [Specific purpose].',
          tr: '[Veri kategorileri] kapsamındaki verilerimin [Belirli amaç] için işlenmesine açık rıza veriyorum.',
        } } },
    },
  },
})
