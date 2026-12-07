const documents = [
  { id: 'invoice', en: ['Supplier invoice', 'Invoice number', 'Total amount', 'Payment received'],
    tr: ['Tedarikçi faturası', 'Fatura numarası', 'Toplam tutar', 'Ödeme alındı'], base: 125.5, step: 17.25 },
  { id: 'order', en: ['Warehouse order', 'Order code', 'Units ordered', 'Urgent delivery'],
    tr: ['Depo siparişi', 'Sipariş kodu', 'Sipariş adedi', 'Acil teslimat'], base: 32, step: 3 },
  { id: 'service', en: ['Service record', 'Service request ID', 'Hours worked', 'Customer approved'],
    tr: ['Servis kaydı', 'Servis talep no', 'Çalışma saati', 'Müşteri onayladı'], base: 2, step: 0.5 },
  { id: 'stock', en: ['Inventory count', 'Asset identifier', 'Items counted', 'Stock verified'],
    tr: ['Stok sayımı', 'Varlık numarası', 'Sayılan ürünler', 'Stok doğrulandı'], base: 75, step: 23 },
  { id: 'rental', en: ['Equipment rental', 'Contract code', 'Days rented', 'Deposit paid'],
    tr: ['Ekipman kiralama', 'Sözleşme kodu', 'Kiralama günü', 'Depozito ödendi'], base: 3, step: 2 },
] as const

export const extractionCases = documents.flatMap(document => Array.from({ length: 8 }, (_, index) => {
  const locale = index % 2 === 0 ? 'en' : 'tr'
  const source = index % 4 < 2 ? 'pdf' : 'scan'
  const ordinal = String(index + 1).padStart(2, '0')
  const [title, identifier, amount, approved] = document[locale]
  return {
    id: `${document.id}-${ordinal}-${locale}-${source}`, locale, source, title,
    layout: index < 4 ? 'rows' : 'grid',
    fields: [
      { key: 'identifier', label: identifier, value: `${document.id.toUpperCase()}-${482 + index * 13}` },
      { key: 'amount', label: amount, value: document.base + index * document.step },
      { key: 'approved', label: approved, value: index % 3 !== 1 },
    ] as const,
  } as const
}))

export type ExtractionCase = typeof extractionCases[number]
