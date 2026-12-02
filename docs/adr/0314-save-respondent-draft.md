# ADR 0314 — Yayın sürümüne göre taslak kaydı

Durum: Kabul edildi

## Bağlam

Doldururken yapılan kayıt adres değişse dahi aynı oturumun başlangıç kurallarına bağlıdır.

## Karar

`PUT /api/public/v1/sessions/:id/draft` geçerli oturum kanıtı ve yayın şemasında etkin devam ayarı ister. Sayfa kimliği bu yayında bulunmalıdır veya boş olabilir. İstemcinin gönderdiği hesaplanan ve şema dışı alanlar alınmaz. Kilitli alanlar ilk değerlerini korur. Tek transaction aynı oturumun taslağını değiştirir.

Taslak oturumun bitiş tarihini kullanır. Başarılı istek `204` döner. Mevcut bootstrap okuması son değeri ve sayfayı verir.

## Sonuçlar

Devam ayarı kapalı form yanıtlarını otomatik taslak olarak saklamaz. İlk yayın değişmeden dolduranın son düzenlemeleri korunur.
