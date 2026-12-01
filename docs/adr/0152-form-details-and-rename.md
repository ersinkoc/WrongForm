# 0152 — Form ayrıntıları ve ad değiştirme

Durum: Kabul edildi

## Bağlam

Bir form listeden bulunup açılabilmeli ve temel adı düzenlenebilmeli.

## Karar

- Form adı listeden `/admin/forms/:formId` altında açılır. Formlar gezinmede etkin bölüm kalır. Durum, slug ve son düzenleme tarihi ayrıntıda görünür.
- Formun çalışma alanında düzenleme izni olan kişi adı değiştirir. İşlem mevcut Form API'sine güncel ETag'i ile gönderilir. Kaydedilen form ve slug korunarak görünüm güncellenir.
- Çakışma olduğunda ekran güncel kaydı yeniden yükleme eylemi sunar.

## Sonuçlar

Formun ayrıntı adresi paylaşılabilir ve mevcut kuruluş yetkilendirmesine tabidir.
