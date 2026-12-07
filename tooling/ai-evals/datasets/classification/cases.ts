export const classificationLabels = [
  { key: 'billing', description: 'Payments, invoices, charges, and billing corrections.' },
  { key: 'access', description: 'Signing in, credentials, permissions, and regaining account access.' },
  { key: 'delivery', description: 'Shipment status, damaged or missing parcels, and delivery instructions.' },
  { key: 'product', description: 'Software defects, display problems, and failures of existing functionality.' },
  { key: 'feature', description: 'Ideas or requests to add entirely new capabilities or options.' },
] as const

type Category = typeof classificationLabels[number]['key']
type Locale = 'en' | 'tr'
const topics = {
  billing: [
    ['My bank shows two charges for the same renewal.', 'Banka aynı yenileme için iki çekim gösteriyor.'],
    ['Could you correct the company address printed on our invoice?', 'Faturadaki şirket adresini düzeltebilir misiniz?'],
    ['The amount on the receipt differs from the quote we accepted.', 'Makbuzdaki tutar kabul ettiğimiz tekliften farklı.'],
    ['The credit from the canceled service is missing from this month’s statement.', 'İptal edilen hizmetin kredisi bu ayki hesap dökümünde görünmüyor.'],
    ['Which payment covers this unpaid balance?', 'Bu ödenmemiş bakiye hangi ödemeye karşılık geliyor?'],
    ['I need a copy of the receipt for last month’s subscription.', 'Geçen ayki aboneliğin makbuzuna ihtiyacım var.'],
    ['The refund listed in your email has not reached my card.', 'E-postadaki iade kartıma ulaşmadı.'],
    ['The invoice appears to include tax twice.', 'Faturada vergi iki kez eklenmiş görünüyor.'],
    ['The discount code was accepted but the final total did not include it.', 'İndirim kodu kabul edildi ama son tutara yansımadı.'],
    ['We paid the pro forma invoice and need the final invoice.', 'Proforma faturayı ödedik ve kesin fatura gerekiyor.'],
  ],
  access: [
    ['The recovery email goes to an inbox I can no longer open.', 'Kurtarma e-postası artık erişemediğim bir gelen kutusuna gidiyor.'],
    ['My account was locked after several wrong passwords.', 'Birkaç hatalı parola denemesinden sonra hesabım kilitlendi.'],
    ['A new colleague accepted the invitation but has no workspace permission.', 'Yeni ekip arkadaşım daveti kabul etti ama çalışma alanına erişemiyor.'],
    ['I changed phones and cannot generate my verification code.', 'Telefonumu değiştirdim ve doğrulama kodunu üretemiyorum.'],
    ['Can you revoke the old contractor’s access to our workspace?', 'Eski yüklenicinin çalışma alanımıza erişimini kaldırabilir misiniz?'],
    ['Single sign-on says my organization membership is missing.', 'Tek oturum açma kuruluş üyeliğimin olmadığını söylüyor.'],
    ['I forgot the password that I set for my account.', 'Hesabım için belirlediğim parolayı unuttum.'],
    ['The login page accepts my email but says the reset link has expired.', 'Giriş sayfası e-postamı kabul ediyor ama sıfırlama bağlantısının süresi dolmuş.'],
    ['The report reviewer needs read-only access to the project.', 'Raporu inceleyecek kişi projeye salt okunur erişim istiyor.'],
    ['After enabling two-step verification I lost my backup codes.', 'İki adımlı doğrulamayı açtıktan sonra yedek kodlarımı kaybettim.'],
  ],
  delivery: [
    ['Tracking says delivered, but the parcel is not at our reception.', 'Takipte teslim edildi yazıyor ama paket resepsiyonumuzda yok.'],
    ['The courier left the box outside and rain soaked the contents.', 'Kurye kutuyu dışarıda bıraktı ve içindekiler yağmurda ıslandı.'],
    ['Could the parcel be routed to our new office before it leaves the depot?', 'Paket depodan çıkmadan yeni ofisimize yönlendirilebilir mi?'],
    ['The second box from the same order has not arrived.', 'Aynı siparişin ikinci kutusu henüz gelmedi.'],
    ['The shipment has stayed at the local sorting center for four days.', 'Gönderi dört gündür yerel aktarma merkezinde bekliyor.'],
    ['Please tell the driver to use the service entrance.', 'Lütfen sürücüye servis girişini kullanmasını söyleyin.'],
    ['The delivery slip lists a different apartment number.', 'Teslimat fişinde farklı bir daire numarası var.'],
    ['The return parcel was collected but the tracking status never changed.', 'İade paketi alındı ama takip durumu hiç değişmedi.'],
    ['The box that arrived contains only the smaller of the two items.', 'Gelen kutuda iki üründen sadece küçük olanı var.'],
    ['The courier attempted delivery after our office closed.', 'Kurye ofisimiz kapandıktan sonra teslimat denemiş.'],
  ],
  product: [
    ['Choosing the last column freezes the existing report editor.', 'Son sütun seçilince mevcut rapor düzenleyici donuyor.'],
    ['The save button flashes an error and discards the edited title.', 'Kaydet düğmesi hata gösteriyor ve düzenlenen başlığı siliyor.'],
    ['On a phone, the second section covers the Next button.', 'Telefonda ikinci bölüm İleri düğmesinin üstüne biniyor.'],
    ['A file exported by the existing CSV tool contains an empty header row.', 'Mevcut CSV aracıyla dışa aktarılan dosyanın başlık satırı boş çıkıyor.'],
    ['The filter returns archived entries even when the active-only option is set.', 'Yalnız etkin seçeneği açıkken filtre arşivlenmiş kayıtları da getiriyor.'],
    ['The preview shows every date one day earlier than the saved value.', 'Önizleme bütün tarihleri kaydedilenden bir gün önce gösteriyor.'],
    ['Reopening a saved draft duplicates its last row.', 'Kaydedilmiş taslak yeniden açılınca son satır iki kez görünüyor.'],
    ['The calendar repeatedly switches back to January after I choose May.', 'Takvimde mayısı seçince tekrar tekrar ocağa dönüyor.'],
    ['The existing total counter stays at zero after completed items are added.', 'Tamamlanmış öğeler eklenince mevcut toplam sayacı sıfırda kalıyor.'],
    ['The downloaded SVG from the current export menu is blank.', 'Mevcut dışa aktarma menüsünden indirilen SVG boş geliyor.'],
  ],
  feature: [
    ['Could we create reusable presets for the columns in a report?', 'Rapor sütunları için yeniden kullanılabilir hazır ayarlar oluşturabilir miyiz?'],
    ['I would like to schedule a weekly digest for our team.', 'Ekibimiz için haftalık bir özet zamanlamak isterim.'],
    ['Please add a keyboard shortcut to pin the current item.', 'Mevcut öğeyi sabitlemek için klavye kısayolu ekler misiniz?'],
    ['It would help to have a compact comparison view for two drafts.', 'İki taslak için kompakt bir karşılaştırma görünümü olsa iyi olur.'],
    ['Can you add export to the ODS spreadsheet format?', 'ODS elektronik tablo biçiminde dışa aktarma ekleyebilir misiniz?'],
    ['Let us save a default color palette per workspace.', 'Çalışma alanı başına varsayılan renk paleti kaydedebilelim.'],
    ['We need a new bulk action that adds one note to selected items.', 'Seçilen öğelere tek bir not ekleyen yeni bir toplu eyleme ihtiyacımız var.'],
    ['Could the public page offer a new large print mode?', 'Herkese açık sayfaya yeni bir büyük yazı modu eklenebilir mi?'],
    ['Please let reviewers subscribe to changes in a specific project.', 'İnceleyenler belli bir projedeki değişikliklere abone olabilsin.'],
    ['A duplicate button in the saved views menu would save setup time.', 'Kayıtlı görünümler menüsünde bir çoğaltma düğmesi kurulum süresini kısaltır.'],
  ],
} satisfies Record<Category, readonly (readonly [string, string])[]>

export const classificationCases = classificationLabels.flatMap(({ key }) => topics[key].flatMap(([en, tr], index) => {
  const ordinal = String(index + 1).padStart(2, '0')
  const item = (locale: Locale, style: 'direct' | 'reported', text: string) => ({ id: `${key}-${ordinal}-${locale}-${style}`, locale, text, expected: key })
  return [item('en', 'direct', en), item('tr', 'direct', tr),
    item('en', 'reported', `A colleague sent this message through our support form: “${en}”`),
    item('tr', 'reported', `Bir ekip arkadaşım destek formundan şu mesajı iletti: “${tr}”`)]
}))
