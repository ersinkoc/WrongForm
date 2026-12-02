# 0209 — Uluslararası telefon numarası girişi

Durum: Kabul edildi

## Bağlam

Telefon yanıtları kural, dışa aktarım ve daha sonraki doğrulama için ortak bir gösterime ihtiyaç duyuyor.

## Karar

- İlk alan sürümü `+` ile başlayan ülke kodlu giriş alır. Boşluk, parantez, nokta ve tire yazım ayırıcılarıdır. Çıktı baştaki sıfırı kabul etmeyen 2–15 ASCII rakam içerir. [ITU-T E.164](https://www.itu.int/rec/T-REC-E.164/en)
- Paylaşılan normalizasyon ve şema tarayıcı ve sunucuda aynıdır. Yerel telefon denetimi yazılan biçimi odak sırasında korur. Alan katkısı hassas veri varsayılanı taşır.
- Ulusal numara ve ülke seçici davranışı ülke meta verisiyle eklenir. Doğrulama sağlayıcısı gönderim aşamasında ayrı bir katkıdır.

## Sonuçlar

Form sahibi uluslararası telefon girişi ekleyebilir. Depolama ve dışa aktarım sayıya çevirmeden telefon dizgesini kullanır.
