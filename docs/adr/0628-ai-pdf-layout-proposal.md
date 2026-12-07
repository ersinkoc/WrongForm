# ADR 0628 — Etkin PDF tasarımcısıyla AI düzen önerisi
Durum: Kabul edildi

## Bağlam

Tasarım şeması ve varlık planı PDF tasarımcısı eklentisine aittir. VLD 3.3.3 özel eklenti türü doğrulayıcısını katı JSON Schema çıktısına çeviremiyor.

## Karar

Model için VLD’nin desteklediği `unrepresentable: 'any'` dönüşüm seçeneğini kullan. Model çıktısını el değmemiş gerçek tasarım şemasıyla ayrıştır. Metin bağlamı olarak kayıtlı form tanımını ver. En az bir gövde bloğu ve varlık planında yetkisiz yükleme kimliği olmaması gerekir. Üç tamamlanmış geçersiz sonuçta dur.

## Sonuçlar

Dönüşüm seçeneği yalnız model ipucunu etkiler. Başarılı öneri mevcut belge tasarımcısında ayrıca incelenebilir. VLD paketinde `custom` doğrulayıcısına açık JSON Schema üstverisi desteği izlenir.
