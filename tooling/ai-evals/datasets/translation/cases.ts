const languages = { en: 0, tr: 1, de: 2, fr: 3 } as const
export const translationLocales = ['tr', 'de', 'fr'] as const
type Language = keyof typeof languages
type Wording = readonly [en: string, tr: string, de: string, fr: string]

const subjects: readonly Wording[] = [
  ['Travel', 'Seyahat', 'Reise', 'Voyage'],
  ['Equipment', 'Ekipman', 'Ausrüstung', 'Équipement'],
  ['Training', 'Eğitim', 'Schulung', 'Formation'],
  ['Delivery', 'Teslimat', 'Lieferung', 'Livraison'],
  ['Maintenance', 'Bakım', 'Wartung', 'Maintenance'],
  ['Access', 'Erişim', 'Zugang', 'Accès'],
  ['Reimbursement', 'Geri ödeme', 'Erstattung', 'Remboursement'],
  ['Support', 'Destek', 'Support', 'Assistance'],
  ['Purchase', 'Satın alma', 'Einkauf', 'Achat'],
  ['Registration', 'Kayıt', 'Anmeldung', 'Inscription'],
  ['Contract', 'Sözleşme', 'Vertrag', 'Contrat'],
  ['Inspection', 'Denetim', 'Inspektion', 'Inspection'],
  ['Interview', 'Görüşme', 'Gespräch', 'Entretien'],
  ['Appointment', 'Randevu', 'Termin', 'Rendez-vous'],
  ['Permit', 'İzin', 'Genehmigung', 'Autorisation'],
  ['Billing', 'Faturalandırma', 'Abrechnung', 'Facturation'],
  ['Inventory', 'Envanter', 'Inventar', 'Inventaire'],
  ['Scheduling', 'Planlama', 'Terminplanung', 'Planification'],
  ['Feedback', 'Geri bildirim', 'Rückmeldung', 'Retour'],
  ['Renewal', 'Yenileme', 'Verlängerung', 'Renouvellement'],
]

const templates: readonly Wording[] = [
  ['% — prepared for {{ applicant }}', '% — {{ applicant }} için hazırlandı', '% — für {{ applicant }} vorbereitet', '% — préparé pour {{ applicant }}'],
  ['% — reference {{ $submission.number }}', '% — referans {{ $submission.number }}', '% — Referenz {{ $submission.number }}', '% — référence {{ $submission.number }}'],
  ['% — contact {{ contact.email }}', '% — iletişim {{ contact.email }}', '% — Kontakt {{ contact.email }}', '% — contact {{ contact.email }}'],
  ['% — [read the policy](#policy) before {{ deadline }}', '% — {{ deadline }} öncesinde [politikayı okuyun](#policy)',
    '% — [Richtlinie lesen](#policy) vor {{ deadline }}', '% — [lire la politique](#policy) avant {{ deadline }}'],
  ['% — {{ first_name }} / {{ last_name }}', '% — {{ first_name }} / {{ last_name }}', '% — {{ last_name }} / {{ first_name }}', '% — {{ first_name }} / {{ last_name }}'],
  ['% — total {{ amount }} {{ currency }}', '% — toplam {{ amount }} {{ currency }}', '% — Summe {{ amount }} {{ currency }}', '% — total {{ amount }} {{ currency }}'],
  ['% — [view details](https://example.test/work?lang=en#details)', '% — [ayrıntıları gör](https://example.test/work?lang=en#details)',
    '% — [Details ansehen](https://example.test/work?lang=en#details)', '% — [voir les détails](https://example.test/work?lang=en#details)'],
  ['% — {{ status }} at {{ updated_at }}', '% — {{ updated_at }} anında {{ status }}', '% — {{ status }} am {{ updated_at }}', '% — {{ status }} le {{ updated_at }}'],
  ['% — {{ owner }} confirmed; send a copy to {{ owner }}.', '% — {{ owner }} onayladı; {{ owner }} için bir kopya gönderin.',
    '% — {{ owner }} hat bestätigt; eine Kopie an {{ owner }} senden.', '% — {{ owner }} a confirmé; envoyer une copie à {{ owner }}.'],
  ['% — [open the form](#form) or [check the form](#form)', '% — [formu aç](#form) veya [formu denetle](#form)',
    '% — [Formular öffnen](#form) oder [Formular prüfen](#form)', '% — [ouvrir le formulaire](#form) ou [vérifier le formulaire](#form)'],
  ['% — include {{ concat("}}", reference) }} in the subject.', '% — konuya {{ concat("}}", reference) }} ekleyin.',
    '% — {{ concat("}}", reference) }} in den Betreff aufnehmen.', '% — inclure {{ concat("}}", reference) }} dans l’objet.'],
  ['% — [open reference](https://example.test/r/{{ id }}#top)', '% — [referansı aç](https://example.test/r/{{ id }}#top)',
    '% — [Referenz öffnen](https://example.test/r/{{ id }}#top)', '% — [ouvrir la référence](https://example.test/r/{{ id }}#top)'],
  ['% — [renew](#renew) by {{ expires }}; [get help](#help)', '% — {{ expires }} öncesi [yenile](#renew); [yardım al](#help)',
    '% — bis {{ expires }} [erneuern](#renew); [Hilfe erhalten](#help)', '% — [renouveler](#renew) avant {{ expires }}; [obtenir de l’aide](#help)'],
  ['% — {{ count(items) }} items ready.', '% — {{ count(items) }} öğe hazır.', '% — {{ count(items) }} Einträge bereit.', '% — {{ count(items) }} éléments prêts.'],
  ['% — verify the details and continue.', '% — ayrıntıları doğrulayın ve devam edin.', '% — Angaben prüfen und fortfahren.', '% — vérifier les détails et continuer.'],
]

export const translationFixtures = subjects.flatMap((subject, subjectIndex) => templates.map((template, templateIndex) => {
  function text(locale: Language) {
    const index = languages[locale]
    return template[index].replace('%', subject[index])
  }
  return {
    id: `translation-${subjectIndex + 1}-${templateIndex + 1}`,
    source: text('en'),
    expected: { tr: text('tr'), de: text('de'), fr: text('fr') },
  }
}))
